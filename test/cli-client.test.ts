import { readFileSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  buildMoveMoneyArgv,
  CliMercuryClient,
  parseJsonOutput,
} from "../src/client/CliMercuryClient.js";
import { Redactor } from "../src/security/redact.js";
import { Secret } from "../src/security/secret.js";

/**
 * Contract tests against test/bin/mercury, a stub that records argv + env and returns
 * fixture JSON. No network, no real CLI, no money.
 */
const STUB = resolve(import.meta.dirname, "bin", "mercury");
const CALLS = resolve(import.meta.dirname, ".tmp", "stub-calls.jsonl");
const READ = "secret-token:mercury_read_TESTREADTOKEN";
const WRITE = "secret-token:mercury_write_TESTWRITETOKEN";

type Call = { argv: string[]; env: Record<string, string> };
const calls = (): Call[] =>
  readFileSync(CALLS, "utf8")
    .trim()
    .split("\n")
    .map((l) => JSON.parse(l));

function client(extra: Partial<ConstructorParameters<typeof CliMercuryClient>[0]> = {}) {
  return new CliMercuryClient({
    binary: STUB,
    readToken: new Secret(READ),
    writeToken: new Secret(WRITE),
    redactor: new Redactor(),
    ...extra,
  });
}

beforeEach(() => rmSync(CALLS, { force: true }));

describe("tokens reach the CLI only via the child env, with least privilege", () => {
  it("reads use the read token; it is never in argv", async () => {
    process.env.MERCURY_API_KEY = "secret-token:PARENT_SHELL_TOKEN";
    try {
      await client().listAccounts();
    } finally {
      delete process.env.MERCURY_API_KEY;
    }
    const [c] = calls();
    expect(c?.env.MERCURY_API_KEY).toBe(READ);
    expect(c?.argv.join(" ")).not.toContain("TESTREADTOKEN");
    expect(c?.argv).not.toContain("--api-key");
    // Parent env is not inherited (allowlist), so a token exported in the user's shell can't leak in.
    expect(JSON.stringify(c?.env)).not.toContain("PARENT_SHELL_TOKEN");
    expect(Object.keys(c?.env ?? {}).sort()).toEqual(
      expect.arrayContaining(["HOME", "MERCURY_API_KEY", "MERCURY_NO_UPDATE_CHECK", "PATH"]),
    );
  });

  it("writes use the write token", async () => {
    await client().moveMoney(
      {
        kind: "internal",
        sourceAccountId: "acc_a",
        destinationAccountId: "acc_b",
        amountCents: 250_000,
        note: null,
      },
      "request",
      "11111111-2222-4333-8444-555555555555",
    );
    const [c] = calls();
    expect(c?.env.MERCURY_API_KEY).toBe(WRITE);
    expect(c?.argv.join(" ")).not.toContain("TESTWRITETOKEN");
  });

  it("without a read token, reads refuse rather than fall back to the write token", async () => {
    await expect(client({ readToken: undefined }).listAccounts()).rejects.toThrow(/No read token/);
  });

  it("without a write token, writes refuse", async () => {
    await expect(
      client({ writeToken: undefined }).updateTransaction({ transactionId: "t", note: "x" }),
    ).rejects.toThrow(/No write token/);
  });
});

describe("CLI errors are redacted before they surface", () => {
  it("a CLI that echoes the token and an account number on stderr leaks neither", async () => {
    const err = await client()
      .updateTransaction({ transactionId: "t", note: "LEAK_TOKEN_ON_ERROR" })
      .catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    const msg = (err as Error).message;
    expect(msg).toContain("401");
    expect(msg).not.toContain("TESTWRITETOKEN");
    expect(msg).not.toContain("000123454821");
    expect(msg).toContain("••4821");
  });
});

describe("full account numbers stop at the client boundary", () => {
  it("accounts, recipients, transactions are mapped to last-4 only", async () => {
    const c = client();
    const all = JSON.stringify([
      await c.listAccounts(),
      await c.listRecipients(),
      await c.listTransactions("acc_ops"),
    ]);
    for (const full of ["202212344410", "091311229", "000123454821", "121000248"])
      expect(all).not.toContain(full);
    expect(all).toContain('"last4":"4410"');
    expect(all).toContain('"last4":"4821"');
    const [acct] = await c.listAccounts();
    expect(acct).toMatchObject({
      availableCents: 1_824_012,
      currentCents: 1_830_000,
      kind: "checking",
    });
  });
});

describe("command contract (what would run against the real CLI)", () => {
  const key = "11111111-2222-4333-8444-555555555555";
  const internal = {
    kind: "internal",
    sourceAccountId: "acc_a",
    destinationAccountId: "acc_b",
    amountCents: 250_000,
    note: "top-up",
  } as const;
  const payment = {
    kind: "payment",
    sourceAccountId: "acc_a",
    recipientId: "rcp_wf",
    paymentMethod: "ach",
    amountCents: 7,
    note: null,
  } as const;

  it.each([
    [
      internal,
      "request",
      "request-transfer request-transfer --source-account-id acc_a --destination-account-id acc_b --amount 2500.00 --idempotency-key KEY --note top-up",
    ],
    [
      internal,
      "direct",
      "payments transfer --source-account-id acc_a --destination-account-id acc_b --amount 2500.00 --idempotency-key KEY --note top-up",
    ],
    [
      payment,
      "request",
      "payments request --account-id acc_a --recipient-id rcp_wf --amount 0.07 --payment-method ach --idempotency-key KEY",
    ],
    [
      payment,
      "direct",
      "payments create --account-id acc_a --recipient-id rcp_wf --amount 0.07 --payment-method ach --idempotency-key KEY",
    ],
  ] as const)("%o in %s mode", (m, mode, expected) => {
    expect(buildMoveMoneyArgv(m, mode, key).join(" ")).toBe(expected.replace("KEY", key));
  });

  it("adds the confirm flag and json format; sandbox adds --environment", async () => {
    await client({ environment: "sandbox" }).moveMoney(payment, "request", key);
    const [c] = calls();
    expect(c?.argv.slice(0, 4)).toEqual(["--environment", "sandbox", "payments", "request"]);
    expect(c?.argv).toContain("--yes");
    expect(c?.argv.slice(-2)).toEqual(["--format", "json"]);
  });

  it("dry run spawns nothing and needs no write token", async () => {
    const seen: string[][] = [];
    const c = client({
      dryRun: true,
      writeToken: undefined,
      onCommand: (argv) => seen.push([...argv]),
    });
    const res = await c.moveMoney(internal, "direct", key);
    expect(res).toMatchObject({ status: "dry_run", reference: null });
    expect(res.command).toMatch(
      /mercury payments transfer .*--amount 2500\.00 .*--yes --format json$/,
    );
    expect(res.command).not.toContain("secret-token");
    expect(seen[0]?.slice(1, 3)).toEqual(["payments", "transfer"]);
    expect(() => calls()).toThrow(); // stub log never created
  });

  it("parses array, wrapped, single-object and JSON Lines output", () => {
    expect(parseJsonOutput('[{"id":1}]')).toEqual([{ id: 1 }]);
    expect(parseJsonOutput('{"accounts":[{"id":1}]}')).toEqual([{ id: 1 }]);
    expect(parseJsonOutput('{"id":1}')).toEqual([{ id: 1 }]);
    expect(parseJsonOutput('{"id":1}\n{"id":2}\n')).toEqual([{ id: 1 }, { id: 2 }]);
    expect(parseJsonOutput("")).toEqual([]);
  });
});
