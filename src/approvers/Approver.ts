/**
 * A human-facing channel that can show a proposal and collect an explicit decision.
 *
 * The defining property: the model cannot answer it. MCP elicitation is rendered by the client
 * UI and answered by the user; the loopback page is opened in the user's browser with a secret
 * URL that never appears in tool output; chat approval needs a code from the user's
 * authenticator app, which the model can relay but never produce. There is deliberately no
 * `approve` tool.
 */
export interface ApprovalCard {
  proposalId: string;
  digest: string;
  code: string;
  /** Plain-text confirmation card: amount, source, destination, resulting balances, mode. */
  text: string;
  expiresAt: string;
}

export type ApproverOutcome =
  | { kind: "approved" }
  | { kind: "declined"; reason: string }
  /** The decision happens out of band; the model should call execute again afterwards. */
  | { kind: "pending"; message: string };

export interface Approver {
  readonly channel: "elicitation" | "loopback" | "chat" | "card";
  /** `reply` is what the user typed in chat to approve, relayed by the model (chat channel only). */
  request(card: ApprovalCard, reply?: string): Promise<ApproverOutcome>;
  /** One line telling the user how to approve this card. */
  howToApprove(code: string): string;
}

export function normalizeCode(code: unknown): string {
  return typeof code === "string" ? code.trim().toUpperCase().replace(/\s+/g, "") : "";
}
