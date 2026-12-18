import type { ExecMode, PaymentMethod } from "./client/MercuryClient.js";
import type { Cents } from "./money.js";
import type { ProposalAction } from "./proposals/proposal.js";

export interface Policy {
  /** How approved money movements reach Mercury. Part of every proposal's digest. */
  mode: ExecMode;
  /** Hard ceiling per proposal, independent of balances. */
  maxTransferCents: Cents;
  allowedPaymentMethods: PaymentMethod[];
  proposalTtlMs: number;
  approvalTtlMs: number;
  /** Notes/categories/receipts. Money movement ignores this and ALWAYS needs a human. */
  requireApprovalForMetadata: boolean;
  /** If set, receipts may only be attached from inside this directory. */
  receiptRoot: string | null;
  maxReceiptBytes: number;
}

export const DEFAULT_POLICY: Policy = {
  mode: "request",
  maxTransferCents: 25_000_00,
  allowedPaymentMethods: ["ach", "realTimePayment"],
  proposalTtlMs: 15 * 60_000,
  approvalTtlMs: 2 * 60_000,
  requireApprovalForMetadata: true,
  receiptRoot: null,
  maxReceiptBytes: 10 * 1024 * 1024,
};

/** Not configurable for money movement: that is the point of this project. */
export function requiresHumanApproval(policy: Policy, action: ProposalAction): boolean {
  if (action.type === "move_money") return true;
  return policy.requireApprovalForMetadata;
}
