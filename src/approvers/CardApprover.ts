import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { StateDir } from "../state/StateDir.js";
import type { ApprovalCard, Approver, ApproverOutcome } from "./Approver.js";

/**
 * Approval on an interactive card in the chat (MCP Apps, `io.modelcontextprotocol/ui`).
 *
 * The chat app renders the propose_* result as a card with an Approve button. The button calls
 * `approve_from_card`, a tool marked app-only: the chat app must hide it from the model, and
 * this server only lists it at all when the client says it supports MCP Apps.
 *
 * Defense in depth, because "app-only" is a promise the chat app keeps, not one the server can
 * check:
 *  - Each card carries a one-time token in the tool result's `_meta`, which hosts give to the
 *    card and not to the model. `approve_from_card` needs it.
 *  - If chat approval is set up (an authenticator secret exists), the card also asks for the
 *    6-digit code, which the model can never produce. That check is the server's own.
 *  - The same reply-in-chat path keeps working, for when the card isn't shown.
 */
export class CardApprover implements Approver {
  readonly channel = "card" as const;
  /** proposalId → SHA-256 of the card's one-time token. On disk too when state is shared. */
  readonly #tokens = new Map<string, Buffer>();
  /** proposalIds the user just approved on their card, with the authenticator code if asked. */
  readonly #taps = new Map<string, { otp?: string }>();

  constructor(
    private readonly chat: Approver | null = null,
    private readonly disk: StateDir | null = null,
  ) {}

  /** Whether the card asks for the 6-digit authenticator code too. */
  get needsAuthenticator(): boolean {
    return this.chat !== null;
  }

  /** Mint the token for a newly shown card. Only goes into the result's `_meta`. */
  issue(proposalId: string): string {
    const token = randomBytes(24);
    const digest = sha256(token);
    this.#tokens.set(proposalId, digest);
    this.disk?.writeJson(this.#file(proposalId), digest.toString("hex"));
    return token.toString("base64url");
  }

  /**
   * Record that the user pressed Approve on the card for this proposal. Returns false if the
   * token is wrong, used, or never issued. The token is burned once the approval goes through,
   * so a mistyped authenticator code can be retried (the chat approver's lockout still applies).
   */
  tap(proposalId: string, token: string, otp?: string): boolean {
    const stored = this.disk?.readJson<string>(this.#file(proposalId));
    const expected = stored ? Buffer.from(stored, "hex") : this.#tokens.get(proposalId);
    const given = sha256(Buffer.from(token, "base64url"));
    if (!expected || given.length !== expected.length || !timingSafeEqual(given, expected))
      return false;
    this.#taps.set(proposalId, { otp });
    return true;
  }

  howToApprove(code: string): string {
    const viaCard =
      "The user approves on the card shown in the chat. Do not call execute_proposal for them.";
    return this.chat
      ? `${viaCard} If they can't see the card: ${this.chat.howToApprove(code)}`
      : viaCard;
  }

  async request(card: ApprovalCard, reply?: string): Promise<ApproverOutcome> {
    const tap = this.#taps.get(card.proposalId);
    this.#taps.delete(card.proposalId);
    let outcome: ApproverOutcome | null = null;
    if (tap) {
      // If the card asked for the authenticator code, check it exactly as a chat reply would be.
      outcome = this.chat
        ? await this.chat.request(card, `${card.code} ${tap.otp ?? ""}`)
        : { kind: "approved" };
    } else if (reply !== undefined && this.chat) {
      outcome = await this.chat.request(card, reply);
    }
    if (outcome) {
      if (outcome.kind === "approved") {
        this.#tokens.delete(card.proposalId);
        this.disk?.remove(this.#file(card.proposalId));
      }
      return outcome;
    }
    return {
      kind: "pending",
      message:
        "Waiting for the user to approve on the card in the chat. Nothing has happened. Never approve for them.",
    };
  }

  #file(proposalId: string): string {
    if (!/^[0-9a-f-]{36}$/i.test(proposalId)) throw new Error("Invalid proposal id");
    return `cards/${proposalId.toLowerCase()}.json`;
  }
}

function sha256(b: Buffer): Buffer {
  return createHash("sha256").update(b).digest();
}
