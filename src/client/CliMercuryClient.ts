import { execFile } from "node:child_process";
import { centsToDecimal, dollarsToCents } from "../money.js";
import { last4Mask, type Redactor } from "../security/redact.js";
import type { Secret } from "../security/secret.js";
import {
  type Account,
  type AccountKind,
  type Category,
  type ExecMode,
  type MercuryClient,
  MercuryClientError,
  type MoneyMovement,
  type MovementResult,
  type PaymentMethod,
  type ReceiptAttachment,
  type Recipient,
  type Transaction,
  type TransactionUpdate,
} from "./MercuryClient.js";

/**
 * Drives the official Mercury CLI (github.com/MercuryTechnologies/mercury-cli), version
 * MIN_CLI_VERSION or later. Every command below was run through real CLI builds (0.11.8 and
 * 0.17.0) against a local mock of the Mercury API: see test/real-cli.contract.test.ts.
 *
 * Security properties (each covered by test/cli-client.test.ts):
 *  - Spawned with execFile: no shell, no string interpolation, args are an array.
 *  - The token is passed ONLY via the child's MERCURY_API_KEY env var, never argv (argv is
 *    visible to every local user via `ps`). The child env is built from an allowlist, so a
 *    MERCURY_API_KEY in the parent environment is never inherited by accident.
 *  - Reads get the read token; only approved writes get the write token.
 *  - stderr/stdout in errors pass through the Redactor before they can surface anywhere.
 *  - Dry-run mode builds the exact command but never spawns it.
 *  - The IP allowlist is untouched: the CLI calls Mercury directly from this machine.
 */
export interface CliOptions {
  readToken?: Secret;
  writeToken?: Secret;
  redactor: Redactor;
  /** Path or name of the CLI binary. Default "mercury". */
  binary?: string;
  /** Tests only: point the CLI at a local mock of the Mercury API (`--base-url`). */
  baseUrl?: string;
  /** Mercury environment; "sandbox" is passed through as `--environment sandbox`. */
  environment?: "production" | "sandbox";
  /** When true, write commands are recorded and returned, never executed. */
  dryRun?: boolean;
  /**
   * The CLI asks "Proceed? [Y/n]" before money movement, and without a terminal it refuses
   * ("Use --yes to skip confirmation prompts"). Approval already happened in this server, so
   * we pass `--yes`.
   */
  confirmFlag?: string | null;
  timeoutMs?: number;
  /** Observer for dry-run and tests. Receives argv only; the token is never included. */
  onCommand?: (argv: readonly string[], role: "read" | "write") => void;
}

export class CliMercuryClient implements MercuryClient {
  readonly name = "mercury-cli";
  readonly #o: Required<Omit<CliOptions, "readToken" | "writeToken" | "onCommand" | "baseUrl">> &
    Pick<CliOptions, "readToken" | "writeToken" | "onCommand" | "baseUrl">;
  readonly dryRunLog: string[][] = [];

  constructor(options: CliOptions) {
    this.#o = {
      binary: "mercury",
      environment: "production",
      dryRun: false,
      confirmFlag: "--yes",
      timeoutMs: 30_000,
      ...options,
    };
    options.redactor.track(options.readToken);
    options.redactor.track(options.writeToken);
  }

  // ---------- reads ----------

  async listAccounts(): Promise<Account[]> {
    const rows = await this.#read(["accounts", "list"]);
    return rows.map(toAccount);
  }

  async listRecipients(): Promise<Recipient[]> {
    const rows = await this.#read(["recipients", "list"]);
    return rows.map(toRecipient);
  }

  async listTransactions(accountId: string, opts: { limit?: number } = {}): Promise<Transaction[]> {
    const rows = await this.#read([
      "transactions",
      "list",
      "--account-id",
      accountId,
      "--order",
      "desc",
      "--max-items",
      String(opts.limit ?? 25),
    ]);
    return rows.map((r) => toTransaction(r, accountId));
  }

  async listCategories(): Promise<Category[]> {
    const rows = await this.#read(["categories", "list"]);
    return rows.map((r) => ({ id: str(r.id), name: str(r.name) }));
  }

  // ---------- writes (only reachable through an approved proposal) ----------

  async moveMoney(
    m: MoneyMovement,
    mode: ExecMode,
    idempotencyKey: string,
  ): Promise<MovementResult> {
    const argv = buildMoveMoneyArgv(m, mode, idempotencyKey);
    if (this.#o.confirmFlag) argv.push(this.#o.confirmFlag);
    const out = await this.#write(argv);
    const obj = (out[0] ?? {}) as Record<string, unknown>;
    if (this.#o.dryRun)
      return { status: "dry_run", reference: null, command: this.dryRunLog.at(-1)?.join(" ") };
    const reference =
      optStr(obj.requestId) ??
      optStr(obj.id) ??
      optStr((obj.debitTransaction as Record<string, unknown> | undefined)?.id);
    return { status: mode === "request" ? "pending_mercury_approval" : "executed", reference };
  }

  async updateTransaction(u: TransactionUpdate): Promise<void> {
    const argv = ["transactions", "update", "--transaction-id", u.transactionId];
    if (u.note !== undefined) argv.push("--note", u.note);
    if (u.categoryId !== undefined) argv.push("--category-id", u.categoryId);
    await this.#write(argv);
  }

  async attachReceipt(a: ReceiptAttachment): Promise<void> {
    await this.#write([
      "transactions",
      "attachments",
      "attach",
      "--transaction-id",
      a.transactionId,
      "--file",
      a.filePath,
      "--attachment-type",
      "receipt",
    ]);
  }

  /**
   * Fails unless the installed CLI is new enough. 0.14.0 added `request-transfer`, which
   * request mode needs; older builds also lack commands this client uses.
   */
  async assertSupportedVersion(): Promise<string> {
    const version = await new Promise<string>((resolve, reject) =>
      execFile(
        this.#o.binary,
        ["--version"],
        {
          env: { PATH: process.env.PATH ?? "/usr/bin:/bin", MERCURY_NO_UPDATE_CHECK: "1" },
          timeout: 10_000,
        },
        (error, stdout) => {
          if (error) {
            reject(
              new MercuryClientError(
                (error as NodeJS.ErrnoException).code === "ENOENT"
                  ? `Mercury CLI not found ("${this.#o.binary}"). Install: https://github.com/MercuryTechnologies/mercury-cli`
                  : "Could not read the Mercury CLI version",
              ),
            );
            return;
          }
          resolve(/(\d+\.\d+\.\d+)/.exec(stdout)?.[1] ?? "0.0.0");
        },
      ),
    );
    if (compareVersions(version, MIN_CLI_VERSION) < 0) {
      throw new MercuryClientError(
        `Mercury CLI ${version} is too old. This server needs ${MIN_CLI_VERSION} or later. Run: mercury upgrade`,
      );
    }
    return version;
  }

  // ---------- plumbing ----------

  #read(argv: string[]): Promise<Record<string, unknown>[]> {
    if (!this.#o.readToken) {
      throw new MercuryClientError(
        "No read token configured. Set MERCURY_MCP_READ_TOKEN or store one in the OS keychain (see docs/SECURITY.md).",
      );
    }
    return this.#exec([...argv, "--format", "jsonl"], this.#o.readToken, "read");
  }

  async #write(argv: string[]): Promise<Record<string, unknown>[]> {
    const full = [...argv, "--format", "json"];
    if (this.#o.dryRun) {
      // Dry run needs no write token at all: nothing is spawned.
      this.#o.onCommand?.([this.#o.binary, ...full], "write");
      this.dryRunLog.push([this.#o.binary, ...full]);
      return [];
    }
    if (!this.#o.writeToken) {
      throw new MercuryClientError(
        "No write token configured. Set MERCURY_MCP_WRITE_TOKEN or store one in the OS keychain (see docs/SECURITY.md).",
      );
    }
    return this.#exec(full, this.#o.writeToken, "write");
  }

  #exec(argv: string[], token: Secret, role: "read" | "write"): Promise<Record<string, unknown>[]> {
    const globals = [
      ...(this.#o.baseUrl ? ["--base-url", this.#o.baseUrl] : []),
      ...(this.#o.environment === "sandbox" ? ["--environment", "sandbox"] : []),
    ];
    const args = [...globals, ...argv];
    this.#o.onCommand?.([this.#o.binary, ...args], role);
    const env: NodeJS.ProcessEnv = {
      // Allowlisted environment only. Nothing else from the parent leaks into the child.
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      HOME: process.env.HOME ?? "",
      LANG: "C.UTF-8",
      MERCURY_NO_UPDATE_CHECK: "1",
      NO_COLOR: "1",
      MERCURY_API_KEY: token.reveal(),
    };
    return new Promise((resolve, reject) => {
      execFile(
        this.#o.binary,
        args,
        { env, timeout: this.#o.timeoutMs, maxBuffer: 16 * 1024 * 1024, shell: false },
        (error, stdout, stderr) => {
          if (error) {
            const code = (error as NodeJS.ErrnoException).code;
            if (code === "ENOENT") {
              reject(
                new MercuryClientError(
                  `Mercury CLI not found ("${this.#o.binary}"). Install: https://github.com/MercuryTechnologies/mercury-cli`,
                ),
              );
              return;
            }
            const detail = this.#o.redactor
              .redact(`${stderr || stdout || error.message}`.trim())
              .slice(0, 600);
            reject(
              new MercuryClientError(
                `Mercury CLI failed (${argv.slice(0, 2).join(" ")}): ${detail}`,
                true,
              ),
            );
            return;
          }
          try {
            resolve(parseJsonOutput(stdout));
          } catch {
            reject(
              new MercuryClientError(
                `Could not parse Mercury CLI output for "${argv.slice(0, 2).join(" ")}"`,
              ),
            );
          }
        },
      );
    });
  }
}

export const MIN_CLI_VERSION = "0.14.0";

export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  return 0;
}

/** Exact CLI invocation for a money movement. Exported for contract tests and the docs. */
export function buildMoveMoneyArgv(
  m: MoneyMovement,
  mode: ExecMode,
  idempotencyKey: string,
): string[] {
  const amount = centsToDecimal(m.amountCents);
  const note = m.note ? ["--note", m.note] : [];
  if (m.kind === "internal") {
    const head =
      mode === "direct" ? ["payments", "transfer"] : ["request-transfer", "request-transfer"];
    return [
      ...head,
      "--source-account-id",
      m.sourceAccountId,
      "--destination-account-id",
      m.destinationAccountId,
      "--amount",
      amount,
      "--idempotency-key",
      idempotencyKey,
      ...note,
    ];
  }
  return [
    "payments",
    mode === "direct" ? "create" : "request",
    "--account-id",
    m.sourceAccountId,
    "--recipient-id",
    m.recipientId,
    "--amount",
    amount,
    "--payment-method",
    m.paymentMethod,
    "--idempotency-key",
    idempotencyKey,
    ...note,
  ];
}

/** Accepts a JSON array, an object wrapping an array, a single object, or JSON Lines. */
export function parseJsonOutput(stdout: string): Record<string, unknown>[] {
  const text = stdout.trim();
  if (!text) return [];
  try {
    const parsed: unknown = JSON.parse(text);
    if (Array.isArray(parsed)) return parsed as Record<string, unknown>[];
    if (parsed && typeof parsed === "object") {
      for (const key of ["accounts", "recipients", "transactions", "categories", "items", "data"]) {
        const inner = (parsed as Record<string, unknown>)[key];
        if (Array.isArray(inner)) return inner as Record<string, unknown>[];
      }
      return [parsed as Record<string, unknown>];
    }
  } catch {
    // fall through to JSON Lines
  }
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

// ---------- mapping raw API shapes to domain objects (full numbers stop here) ----------

const str = (v: unknown): string => (typeof v === "string" ? v : v == null ? "" : String(v));
const optStr = (v: unknown): string | null => (typeof v === "string" && v ? v : null);
const num = (v: unknown): number => (typeof v === "number" ? v : Number(v ?? 0));
const last4 = (v: unknown): string | null => (optStr(v) ? last4Mask(str(v)).slice(2) : null);

function toAccount(r: Record<string, unknown>): Account {
  const rawKind = str(r.kind ?? r.type).toLowerCase();
  const kind: AccountKind = rawKind.includes("checking")
    ? "checking"
    : rawKind.includes("saving")
      ? "savings"
      : rawKind.includes("treasury")
        ? "treasury"
        : "other";
  return {
    id: str(r.id),
    name: str(r.nickname ?? r.name),
    kind,
    last4: last4(r.accountNumber) ?? "????",
    availableCents: dollarsToCents(num(r.availableBalance)),
    currentCents: dollarsToCents(num(r.currentBalance)),
  };
}

const METHODS: PaymentMethod[] = ["ach", "domesticWire", "realTimePayment", "check"];

function toRecipient(r: Record<string, unknown>): Recipient {
  const eri = (r.electronicRoutingInfo ?? {}) as Record<string, unknown>;
  const method = str(r.defaultPaymentMethod) as PaymentMethod;
  return {
    id: str(r.id),
    name: str(r.nickname ?? r.name),
    last4: last4(eri.accountNumber),
    bankName: optStr(eri.bankName),
    defaultPaymentMethod: METHODS.includes(method) ? method : null,
  };
}

function toTransaction(r: Record<string, unknown>, accountId: string): Transaction {
  return {
    id: str(r.id),
    accountId,
    amountCents: dollarsToCents(num(r.amount)),
    counterparty: str(r.counterpartyNickname ?? r.counterpartyName),
    status: str(r.status),
    postedAt: optStr(r.postedAt) ?? optStr(r.createdAt),
    note: optStr(r.note),
    categoryId: optStr((r.categoryData as Record<string, unknown> | undefined)?.id),
    externalText: optStr(r.externalMemo) ?? optStr(r.bankDescription),
  };
}
