import type { Cents } from "../money.js";

/**
 * THE SEAM.
 *
 * Every tool in this server talks to Mercury only through this interface. Today it is
 * implemented by `CliMercuryClient` (shells out to the official `mercury` CLI) and
 * `FakeMercuryClient` (in-memory, for trying it out and tests). Inside Mercury's core MCP it would be
 * implemented by a thin adapter over the API client that MCP already uses — see docs/UPGRADE.md.
 *
 * Rules for implementations:
 *  - Return domain objects, never raw API payloads. Full account/routing/card numbers must not
 *    cross this boundary: only their last 4 digits do.
 *  - Money is integer cents.
 *  - Writes take an idempotency key and must pass it through to Mercury.
 */
export interface MercuryClient {
  readonly name: string;
  listAccounts(): Promise<Account[]>;
  listRecipients(): Promise<Recipient[]>;
  listTransactions(accountId: string, opts?: { limit?: number }): Promise<Transaction[]>;
  listCategories(): Promise<Category[]>;
  moveMoney(
    movement: MoneyMovement,
    mode: ExecMode,
    idempotencyKey: string,
  ): Promise<MovementResult>;
  updateTransaction(update: TransactionUpdate): Promise<void>;
  attachReceipt(attachment: ReceiptAttachment): Promise<void>;
}

export type AccountKind = "checking" | "savings" | "treasury" | "other";

export interface Account {
  id: string;
  name: string;
  kind: AccountKind;
  /** Last 4 digits only. */
  last4: string;
  availableCents: Cents;
  currentCents: Cents;
}

export type PaymentMethod = "ach" | "domesticWire" | "realTimePayment" | "check";

export interface Recipient {
  id: string;
  name: string;
  /** Last 4 digits of the destination bank account, when known. */
  last4: string | null;
  bankName: string | null;
  defaultPaymentMethod: PaymentMethod | null;
}

export interface Transaction {
  id: string;
  accountId: string;
  amountCents: Cents;
  counterparty: string;
  status: string;
  postedAt: string | null;
  note: string | null;
  categoryId: string | null;
  /** Free text that came from a third party (memo, bank description). Untrusted. */
  externalText: string | null;
}

export interface Category {
  id: string;
  name: string;
}

/**
 * `request`: create a Mercury approval request (money moves only after an eligible human approves
 *  it in Mercury). Needs a "Send Money with Approval" token — no IP allowlist required.
 * `direct`: execute immediately. Needs a "Send Money" token, which Mercury requires to be
 *  IP-allowlisted.
 */
export type ExecMode = "request" | "direct";

export type MoneyMovement =
  | {
      kind: "internal";
      sourceAccountId: string;
      destinationAccountId: string;
      amountCents: Cents;
      note: string | null;
    }
  | {
      kind: "payment";
      sourceAccountId: string;
      recipientId: string;
      paymentMethod: PaymentMethod;
      amountCents: Cents;
      note: string | null;
    };

export interface MovementResult {
  /** dry_run: nothing was sent to Mercury. */
  status: "executed" | "pending_mercury_approval" | "dry_run";
  /** dry_run only: the exact CLI command that would have run. Never contains a token. */
  command?: string;
  /** Mercury's id for the transaction or approval request. */
  reference: string | null;
}

export interface TransactionUpdate {
  transactionId: string;
  /** undefined = leave unchanged, "" = clear. */
  note?: string;
  categoryId?: string;
}

export interface ReceiptAttachment {
  transactionId: string;
  filePath: string;
}

/** Thrown by clients. `message` must already be safe to show (no secrets, masked numbers). */
export class MercuryClientError extends Error {
  constructor(
    message: string,
    readonly retryable = false,
  ) {
    super(message);
    this.name = "MercuryClientError";
  }
}
