import type { Secret } from "../security/secret.js";
import { base32Decode, matchTotp, totpStep } from "../security/totp.js";
import type { StateDir } from "../state/StateDir.js";
import {
  type ApprovalCard,
  type Approver,
  type ApproverOutcome,
  normalizeCode,
} from "./Approver.js";

/**
 * Approval inside the chat itself, for clients that can't show an MCP approval box.
 *
 * In a chat, everything the user types passes through the model, so a typed "yes" or a code
 * printed on the card proves nothing: the model could type it too. What the model can't type
 * is a code from the user's authenticator app. So the user approves by replying with:
 *
 *     <card code> <6-digit authenticator code>      e.g.  C745-9B56 482913
 *
 *  - The card code ties the reply to this exact proposal (its digest).
 *  - The authenticator code proves a human with the phone sent it.
 *  - Each authenticator code works once, so a reply can't be replayed onto a later proposal.
 *    With shared state that holds across every server process on the machine. Without it,
 *    codes shown before this process started never work either, since it can't know they were used.
 *  - Five wrong codes lock chat approval for 15 minutes, so the model can't guess.
 */
export const MAX_FAILURES = 5;
export const LOCKOUT_MS = 15 * 60_000;

interface ChatState {
  /** Only codes from this step on are accepted: every earlier one was used or is stale. */
  minStep: number;
  failures: number;
  lockedUntil: number;
}

const STATE_FILE = "chat-approval.json";

export class ChatApprover implements Approver {
  readonly channel = "chat" as const;
  readonly #secret: Buffer;
  #state: ChatState;

  constructor(
    secret: Secret,
    private readonly now: () => Date = () => new Date(),
    private readonly disk: StateDir | null = null,
  ) {
    this.#secret = base32Decode(secret.reveal());
    if (this.#secret.length < 10) throw new Error("approval secret is too short");
    // In memory only: start one step ahead, so a code typed before this process started never
    // works. With shared state, the used-code record survives restarts, so that isn't needed.
    this.#state = { minStep: disk ? 0 : totpStep(now()) + 1, failures: 0, lockedUntil: 0 };
  }

  howToApprove(code: string): string {
    return `To approve, the user replies with this card's code and the 6-digit code from their authenticator app, like: ${code} 123456. Then call execute_proposal with approval set to their reply, word for word.`;
  }

  async request(card: ApprovalCard, reply?: string): Promise<ApproverOutcome> {
    const disk = this.disk;
    if (!disk) return this.#check(card, reply);
    // Read, check and record under one lock, so no other process can use the same code.
    return disk.withLock("chat-approval", () => {
      this.#state = disk.readJson<ChatState>(STATE_FILE) ?? {
        minStep: 0,
        failures: 0,
        lockedUntil: 0,
      };
      const outcome = this.#check(card, reply);
      disk.writeJson(STATE_FILE, this.#state);
      return outcome;
    });
  }

  #check(card: ApprovalCard, reply?: string): ApproverOutcome {
    const nowMs = this.now().getTime();
    if (nowMs < this.#state.lockedUntil) {
      return {
        kind: "pending",
        message: `Chat approval is locked after ${MAX_FAILURES} wrong codes. Try again after ${new Date(this.#state.lockedUntil).toISOString()}.`,
      };
    }
    if (!reply?.trim()) {
      return {
        kind: "pending",
        message: `Waiting for the user. ${this.howToApprove(card.code)} Never make up this reply.`,
      };
    }
    const cardCode = /\b([0-9A-F]{4})\s*-\s*([0-9A-F]{4})\b/i.exec(reply);
    const otp = /(?<![\d-])(\d{3})\s?(\d{3})(?![\d-])/.exec(
      reply.replace(cardCode?.[0] ?? "", " "),
    );
    if (!cardCode || normalizeCode(`${cardCode[1]}-${cardCode[2]}`) !== normalizeCode(card.code)) {
      return this.#fail("The reply doesn't include this card's code. Nothing was approved.");
    }
    if (!otp)
      return this.#fail("The reply has no 6-digit authenticator code. Nothing was approved.");
    const step = matchTotp(this.#secret, `${otp[1]}${otp[2]}`, this.now());
    if (step === null) return this.#fail("That authenticator code is wrong. Nothing was approved.");
    if (step < this.#state.minStep) {
      return this.#fail(
        this.disk
          ? "That authenticator code was already used. Wait for the next code. Nothing was approved."
          : "That authenticator code was already used, or is from before the server started. Wait for the next code. Nothing was approved.",
      );
    }
    this.#state.minStep = step + 1;
    this.#state.failures = 0;
    return { kind: "approved" };
  }

  #fail(message: string): ApproverOutcome {
    this.#state.failures += 1;
    if (this.#state.failures >= MAX_FAILURES) {
      this.#state.failures = 0;
      this.#state.lockedUntil = this.now().getTime() + LOCKOUT_MS;
      return {
        kind: "pending",
        message: `${message} Too many wrong codes: chat approval is locked for 15 minutes.`,
      };
    }
    return { kind: "pending", message: `${message} Ask the user to reply again.` };
  }
}
