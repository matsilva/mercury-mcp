import { createHash } from "node:crypto";
import type { ExecMode, MoneyMovement } from "../client/MercuryClient.js";
import type { Cents } from "../money.js";

/**
 * A Proposal is the complete, immutable description of a write: what will happen, against
 * what state of the world, under which execution mode, until when. Its SHA-256 digest over a
 * canonical encoding is what a human approves. Change anything and it is a different proposal.
 */
export type ProposalAction =
  | { type: "move_money"; movement: MoneyMovement; mode: ExecMode }
  | { type: "update_transaction"; transactionId: string; note?: string; categoryId?: string }
  | {
      type: "attach_receipt";
      transactionId: string;
      filePath: string;
      fileSha256: string;
      fileBytes: number;
    };

export interface BalanceLine {
  accountId: string;
  label: string;
  beforeCents: Cents;
  afterCents: Cents;
}

export interface Preview {
  /** Human-readable lines the approver sees. Part of the digest. */
  summary: string[];
  /** Balances the proposal was computed against. Re-checked right before execution. */
  balances: BalanceLine[];
}

export interface Proposal {
  id: string;
  action: ProposalAction;
  preview: Preview;
  createdAt: string;
  expiresAt: string;
}

/** Deterministic JSON: sorted keys at every level, no whitespace, undefined dropped. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v ?? null)).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
}

export function digestProposal(p: Proposal): string {
  return createHash("sha256").update(canonicalJson(p)).digest("hex");
}

/** Short code the human types to approve, derived from the digest: e.g. "7F3A-92C1". */
export function approvalCode(digest: string): string {
  const s = digest.slice(0, 8).toUpperCase();
  return `${s.slice(0, 4)}-${s.slice(4)}`;
}

export function isMoneyMovement(
  a: ProposalAction,
): a is Extract<ProposalAction, { type: "move_money" }> {
  return a.type === "move_money";
}
