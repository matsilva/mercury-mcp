import { createHash, randomUUID } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import { extname, isAbsolute, relative, resolve } from "node:path";
import type { Approver } from "./approvers/Approver.js";
import { renderCard, shortDigest } from "./card.js";
import type {
  Account,
  MercuryClient,
  PaymentMethod,
  Recipient,
  Transaction,
} from "./client/MercuryClient.js";
import { type Cents, formatUsd } from "./money.js";
import { type Policy, requiresHumanApproval } from "./policy.js";
import { type Approval, ApprovalAuthority, ApprovalError } from "./proposals/approval.js";
import {
  approvalCode,
  type BalanceLine,
  digestProposal,
  type Proposal,
  type ProposalAction,
} from "./proposals/proposal.js";
import { type ProposalRecord, ProposalStore } from "./proposals/store.js";

/** A refusal the model should relay to the user. Always safe to display. */
export class Refusal extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Refusal";
  }
}

export type ExecuteOutcome =
  | {
      status: "executed" | "pending_mercury_approval" | "dry_run";
      message: string;
      record: ProposalRecord;
    }
  | { status: "awaiting_approval"; message: string; record: ProposalRecord }
  | { status: "declined"; message: string; record: ProposalRecord };

export interface ServiceDeps {
  client: MercuryClient;
  policy: Policy;
  approver: Approver | null;
  now?: () => Date;
  store?: ProposalStore;
  authority?: ApprovalAuthority;
  audit?: (event: string, data: Record<string, unknown>) => void;
}

/**
 * The portable core: propose → preview → (human) approve → bind → execute.
 * Independent of MCP and of how Mercury is reached; see docs/UPGRADE.md.
 */
export class ProposalService {
  readonly store: ProposalStore;
  readonly authority: ApprovalAuthority;
  readonly #d: Required<Omit<ServiceDeps, "approver">> & { approver: Approver | null };

  constructor(deps: ServiceDeps) {
    const now = deps.now ?? (() => new Date());
    this.store = deps.store ?? new ProposalStore(now);
    this.authority = deps.authority ?? new ApprovalAuthority(now, deps.policy.approvalTtlMs);
    this.#d = { audit: () => {}, ...deps, now, store: this.store, authority: this.authority };
  }

  setApprover(approver: Approver | null): void {
    this.#d.approver = approver;
  }

  code(r: ProposalRecord): string {
    return approvalCode(r.digest);
  }

  card(r: ProposalRecord): string {
    return renderCard(r.proposal, this.code(r), r.digest);
  }

  // ───────────────────────── propose ─────────────────────────

  async proposeMoveMoney(input: {
    from: string;
    to: string;
    amountCents: Cents;
    note?: string;
    paymentMethod?: PaymentMethod;
  }): Promise<ProposalRecord> {
    const { client, policy } = this.#d;
    if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0)
      throw new Refusal("Amount must be positive.");
    if (input.amountCents > policy.maxTransferCents) {
      throw new Refusal(
        `Amount exceeds this server's per-proposal limit of ${formatUsd(policy.maxTransferCents)}.`,
      );
    }
    const note = cleanNote(input.note);
    const [accounts, recipients] = await Promise.all([
      client.listAccounts(),
      client.listRecipients(),
    ]);
    const source = resolveAccount(accounts, input.from, "source");
    if (input.amountCents > source.availableCents) {
      throw new Refusal(
        `Insufficient available balance in ${label(source)} (${formatUsd(source.availableCents)}).`,
      );
    }
    const destAccount = tryResolveAccount(accounts, input.to);
    const balances: BalanceLine[] = [
      {
        accountId: source.id,
        label: label(source),
        beforeCents: source.availableCents,
        afterCents: source.availableCents - input.amountCents,
      },
    ];
    const summary = [
      `Amount:      ${formatUsd(input.amountCents)}`,
      `From:        ${label(source)}`,
    ];
    let action: ProposalAction;

    if (destAccount) {
      if (destAccount.id === source.id)
        throw new Refusal("Source and destination are the same account.");
      summary.push(`To:          ${label(destAccount)} (your Mercury account)`);
      balances.push({
        accountId: destAccount.id,
        label: label(destAccount),
        beforeCents: destAccount.availableCents,
        afterCents: destAccount.availableCents + input.amountCents,
      });
      action = {
        type: "move_money",
        mode: policy.mode,
        movement: {
          kind: "internal",
          sourceAccountId: source.id,
          destinationAccountId: destAccount.id,
          amountCents: input.amountCents,
          note,
        },
      };
    } else {
      // Only recipients that already exist in Mercury. Creating recipients is out of scope on
      // purpose: a new payee is the highest-risk change in a payments flow.
      const recipient = resolveRecipient(recipients, input.to);
      const method = input.paymentMethod ?? recipient.defaultPaymentMethod ?? "ach";
      if (!policy.allowedPaymentMethods.includes(method)) {
        throw new Refusal(`Payment method ${method} is not allowed by this server's policy.`);
      }
      summary.push(
        `To:          ${recipientLabel(recipient)} (existing Mercury recipient, ${method})`,
      );
      action = {
        type: "move_money",
        mode: policy.mode,
        movement: {
          kind: "payment",
          sourceAccountId: source.id,
          recipientId: recipient.id,
          paymentMethod: method,
          amountCents: input.amountCents,
          note,
        },
      };
    }
    if (note) summary.push(`Note:        ${JSON.stringify(note)}`);
    summary.push(
      policy.mode === "request"
        ? "Execution:   creates a Mercury approval request. No money moves until an eligible approver approves it in Mercury."
        : "Execution:   DIRECT. Money moves as soon as this proposal is approved and executed.",
    );
    return this.#create(action, summary, balances);
  }

  async proposeTransactionUpdate(input: {
    transactionId: string;
    note?: string;
    category?: string;
  }): Promise<ProposalRecord> {
    if (input.note === undefined && input.category === undefined)
      throw new Refusal("Nothing to change: give a note and/or a category.");
    const txn = await this.#findTransaction(input.transactionId);
    let categoryId: string | undefined;
    let categoryName: string | undefined;
    if (input.category !== undefined) {
      const cats = await this.#d.client.listCategories();
      const want = input.category.trim().toLowerCase();
      const cat = cats.find((c) => c.id === input.category || c.name.toLowerCase() === want);
      if (!cat)
        throw new Refusal(
          `Unknown category "${input.category}". Known: ${cats.map((c) => c.name).join(", ")}.`,
        );
      categoryId = cat.id;
      categoryName = cat.name;
    }
    const note = input.note === undefined ? undefined : (cleanNote(input.note) ?? "");
    const summary = [
      `Transaction: ${txn.counterparty} ${formatUsd(txn.amountCents)} on ${(txn.postedAt ?? "").slice(0, 10)}`,
    ];
    if (note !== undefined)
      summary.push(`Note:        ${JSON.stringify(txn.note ?? "")} → ${JSON.stringify(note)}`);
    if (categoryName) summary.push(`Category:    → ${categoryName}`);
    return this.#create(
      { type: "update_transaction", transactionId: txn.id, note, categoryId },
      summary,
      [],
    );
  }

  async proposeReceipt(input: {
    transactionId: string;
    filePath: string;
  }): Promise<ProposalRecord> {
    const txn = await this.#findTransaction(input.transactionId);
    const file = await this.#checkReceiptFile(input.filePath);
    const summary = [
      `Transaction: ${txn.counterparty} ${formatUsd(txn.amountCents)} on ${(txn.postedAt ?? "").slice(0, 10)}`,
      `Receipt:     ${file.path} (${Math.ceil(file.bytes / 1024)} KB, sha256 ${shortDigest(file.sha256)})`,
    ];
    return this.#create(
      {
        type: "attach_receipt",
        transactionId: txn.id,
        filePath: file.path,
        fileSha256: file.sha256,
        fileBytes: file.bytes,
      },
      summary,
      [],
    );
  }

  // ───────────────────────── execute ─────────────────────────

  /** How the user approves this card on the current channel. */
  howToApprove(r: ProposalRecord): string {
    return this.#d.approver?.howToApprove(this.code(r)) ?? "";
  }

  /** `reply` is the user's chat reply, relayed word for word (chat approval only). */
  async execute(proposalId: string, reply?: string): Promise<ExecuteOutcome> {
    const { store, authority, policy } = this.#d;
    const r = store.get(proposalId);
    if (!r) throw new Refusal("No such proposal.");
    assertExecutable(r);

    // 1. Integrity: the stored proposal must still hash to what was shown at creation.
    if (digestProposal(r.proposal) !== r.digest) {
      this.#safeTransition(r, "cancelled", "integrity check failed");
      throw new Refusal(
        "Proposal integrity check failed; it was cancelled. Create a new proposal.",
      );
    }
    // 2. Freshness: don't ask a human to approve a stale picture of their money.
    await this.#assertNoDrift(r);

    // 3. Human approval, through a channel the model cannot answer.
    let approval: Approval;
    if (requiresHumanApproval(policy, r.proposal.action)) {
      const approver = this.#d.approver;
      if (!approver) {
        throw new Refusal(
          "No way to ask the user for approval is set up. See docs/SETUP.md, Approving in chat.",
        );
      }
      const outcome = await approver.request(
        {
          proposalId: r.proposal.id,
          digest: r.digest,
          code: this.code(r),
          text: this.card(r),
          expiresAt: r.proposal.expiresAt,
        },
        reply,
      );
      if (outcome.kind === "pending")
        return { status: "awaiting_approval", message: outcome.message, record: r };
      if (outcome.kind === "declined") {
        this.#safeTransition(r, "cancelled", `declined: ${outcome.reason}`);
        this.#d.audit("declined", { proposalId: r.proposal.id, reason: outcome.reason });
        return {
          status: "declined",
          message: `Not approved (${outcome.reason}). Nothing was executed.`,
          record: r,
        };
      }
      approval = authority.grant(r.proposal.id, r.digest, approver.channel);
    } else {
      approval = authority.grant(r.proposal.id, r.digest, "policy");
    }

    // 4. Bind + burn, synchronously: no await between the state check and consumption, so two
    //    concurrent execute calls cannot both get here.
    if (r.state !== "pending" && r.state !== "failed")
      throw new Refusal(`Proposal is already ${r.state}.`);
    store.transition(r, "approved", approval.channel);
    r.approval = approval;
    try {
      authority.consume(approval, r.proposal.id, digestProposal(r.proposal));
    } catch (e) {
      store.transition(r, "cancelled", e instanceof ApprovalError ? e.reason : "approval error");
      throw new Refusal(
        `${(e as Error).message}. The proposal was cancelled; nothing was executed.`,
      );
    }
    store.transition(r, "executing");
    this.#d.audit("approved", {
      proposalId: r.proposal.id,
      channel: approval.channel,
      digest: r.digest,
    });

    // 5. Re-check after approval (the human may have taken a while), then act.
    try {
      await this.#assertNoDrift(r);
      if (r.proposal.action.type === "attach_receipt")
        await this.#assertReceiptUnchanged(r.proposal.action);
    } catch (e) {
      store.transition(r, "failed", "pre-execution check failed");
      store.transition(r, "cancelled", "stale");
      throw e;
    }
    try {
      const message = await this.#perform(r);
      this.#d.audit(r.state, { proposalId: r.proposal.id, reference: r.result?.reference ?? null });
      return { status: r.result?.status ?? "executed", message, record: r };
    } catch (e) {
      r.error = (e as Error).message;
      store.transition(r, "failed", r.error);
      this.#d.audit("failed", { proposalId: r.proposal.id });
      throw new Refusal(
        `Execution failed: ${r.error}. You may retry this proposal; a retry needs a fresh approval and reuses the same idempotency key, so Mercury will not move money twice.`,
      );
    }
  }

  cancel(proposalId: string): ProposalRecord {
    const r = this.#d.store.get(proposalId);
    if (!r) throw new Refusal("No such proposal.");
    if (!["pending", "approved", "failed"].includes(r.state))
      throw new Refusal(`Proposal is ${r.state}; it cannot be cancelled.`);
    this.#d.store.transition(r, "cancelled", "cancelled by request");
    return r;
  }

  // ───────────────────────── internals ─────────────────────────

  #create(action: ProposalAction, summary: string[], balances: BalanceLine[]): ProposalRecord {
    const now = this.#d.now();
    const proposal: Proposal = {
      id: randomUUID(),
      action,
      preview: { summary, balances },
      createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + this.#d.policy.proposalTtlMs).toISOString(),
    };
    const r = this.#d.store.add(proposal);
    this.#d.audit("proposed", { proposalId: proposal.id, type: action.type, digest: r.digest });
    return r;
  }

  async #perform(r: ProposalRecord): Promise<string> {
    const a = r.proposal.action;
    const { client, store } = this.#d;
    switch (a.type) {
      case "move_money": {
        // The proposal id is the idempotency key: retries of the same approved intent dedupe at Mercury.
        r.result = await client.moveMoney(a.movement, a.mode, r.proposal.id);
        store.transition(r, "executed");
        if (r.result.status === "dry_run") {
          const cmd = r.result.command ? ` It would have run: ${r.result.command}` : "";
          return `DRY RUN: approved, but nothing was sent to Mercury.${cmd}`;
        }
        return r.result.status === "pending_mercury_approval"
          ? `Mercury approval request created (${r.result.reference ?? "no reference"}). No money has moved yet: an eligible approver must approve it in the Mercury app.`
          : `Executed. Mercury reference ${r.result.reference ?? "n/a"}.`;
      }
      case "update_transaction":
        await client.updateTransaction({
          transactionId: a.transactionId,
          note: a.note,
          categoryId: a.categoryId,
        });
        store.transition(r, "executed");
        return "Transaction updated.";
      case "attach_receipt":
        await client.attachReceipt({ transactionId: a.transactionId, filePath: a.filePath });
        store.transition(r, "executed");
        return "Receipt attached.";
    }
  }

  async #assertNoDrift(r: ProposalRecord): Promise<void> {
    if (!r.proposal.preview.balances.length) return;
    const accounts = await this.#d.client.listAccounts();
    for (const line of r.proposal.preview.balances) {
      const now = accounts.find((a) => a.id === line.accountId);
      if (!now || now.availableCents !== line.beforeCents) {
        if (r.state === "pending" || r.state === "failed")
          this.#safeTransition(r, "cancelled", "balances changed");
        throw new Refusal(
          `Balances changed since this proposal was made (${line.label}: was ${formatUsd(line.beforeCents)}, now ${now ? formatUsd(now.availableCents) : "unknown"}). It was cancelled; propose again so the user approves current numbers.`,
        );
      }
    }
  }

  async #findTransaction(id: string): Promise<Transaction> {
    for (const acct of await this.#d.client.listAccounts()) {
      const t = (await this.#d.client.listTransactions(acct.id, { limit: 200 })).find(
        (x) => x.id === id,
      );
      if (t) return t;
    }
    throw new Refusal(`Transaction ${id} not found in recent activity.`);
  }

  async #checkReceiptFile(path: string): Promise<{ path: string; bytes: number; sha256: string }> {
    const { policy } = this.#d;
    if (!isAbsolute(path)) throw new Refusal("Receipt path must be absolute.");
    if (
      ![".pdf", ".png", ".jpg", ".jpeg", ".heic", ".webp"].includes(extname(path).toLowerCase())
    ) {
      throw new Refusal("Receipts must be PDF or image files.");
    }
    let real: string;
    try {
      real = await realpath(path);
    } catch {
      throw new Refusal("Receipt file not found.");
    }
    if (policy.receiptRoot) {
      const root = await realpath(resolve(policy.receiptRoot));
      const rel = relative(root, real);
      if (rel.startsWith("..") || isAbsolute(rel))
        throw new Refusal(`Receipts must live under ${policy.receiptRoot}.`);
    }
    const s = await stat(real);
    if (!s.isFile()) throw new Refusal("Receipt path is not a file.");
    if (s.size > policy.maxReceiptBytes) throw new Refusal("Receipt file is too large.");
    const sha256 = createHash("sha256")
      .update(await readFile(real))
      .digest("hex");
    return { path: real, bytes: s.size, sha256 };
  }

  async #assertReceiptUnchanged(
    a: Extract<ProposalAction, { type: "attach_receipt" }>,
  ): Promise<void> {
    const now = await this.#checkReceiptFile(a.filePath).catch(() => null);
    if (!now || now.sha256 !== a.fileSha256)
      throw new Refusal("The receipt file changed after it was approved. Propose again.");
  }

  #safeTransition(r: ProposalRecord, to: ProposalRecord["state"], note: string): void {
    try {
      this.#d.store.transition(r, to, note);
    } catch {
      // already terminal
    }
  }
}

function assertExecutable(r: ProposalRecord): void {
  switch (r.state) {
    case "pending":
    case "failed":
      return;
    case "executed":
      throw new Refusal(
        "This proposal was already executed. Approvals are single-use; create a new proposal for another transfer.",
      );
    case "executing":
    case "approved":
      throw new Refusal("This proposal is already being executed.");
    case "cancelled":
      throw new Refusal("This proposal was cancelled. Create a new one.");
    case "expired":
      throw new Refusal("This proposal expired. Create a new one.");
  }
}

function cleanNote(note: string | undefined): string | null {
  if (note === undefined) return null;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: stripping control characters is the point
  const clean = note.replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  if (clean.length > 280) throw new Refusal("Note is limited to 280 characters (Mercury's limit).");
  return clean || null;
}

const label = (a: Account) => `${a.name} ••${a.last4}`;
const recipientLabel = (r: Recipient) => `${r.name}${r.last4 ? ` ••${r.last4}` : ""}`;

function matches(query: string, id: string, name: string, last4: string | null): boolean {
  const q = query.trim().toLowerCase().replace(/^•+/, "");
  return q === id.toLowerCase() || q === name.toLowerCase() || (last4 !== null && q === last4);
}

function tryResolveAccount(accounts: Account[], q: string): Account | null {
  const hits = accounts.filter((a) => matches(q, a.id, a.name, a.last4));
  if (hits.length > 1)
    throw new Refusal(`"${q}" matches more than one account; use the account id.`);
  return hits[0] ?? null;
}

function resolveAccount(accounts: Account[], q: string, role: string): Account {
  const a = tryResolveAccount(accounts, q);
  if (!a) throw new Refusal(`Unknown ${role} account "${q}". Use list_accounts to see ids.`);
  return a;
}

function resolveRecipient(recipients: Recipient[], q: string): Recipient {
  const hits = recipients.filter((r) => matches(q, r.id, r.name, r.last4));
  if (hits.length > 1)
    throw new Refusal(`"${q}" matches more than one recipient; use the recipient id.`);
  const r = hits[0];
  if (!r)
    throw new Refusal(
      `"${q}" is not one of your accounts or existing Mercury recipients. Use list_accounts / list_recipients.`,
    );
  return r;
}
