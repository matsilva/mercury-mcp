import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * An Approval is a capability minted only by a human-facing channel (MCP elicitation, the
 * loopback approval page, or chat approval with an authenticator code), never by a tool the model can call. It is:
 *  - bound:      MAC over (proposalId, digest, nonce, expiresAt) with a per-process key
 *  - short-lived: expires minutes after it is granted
 *  - single-use: its nonce is burned atomically when execution starts
 */
export interface Approval {
  proposalId: string;
  digest: string;
  nonce: string;
  expiresAt: string;
  channel: "elicitation" | "loopback" | "chat" | "card" | "policy";
  mac: string;
}

export type ApprovalFailure =
  "bad_signature" | "wrong_proposal" | "digest_mismatch" | "expired" | "already_used";

export class ApprovalError extends Error {
  constructor(readonly reason: ApprovalFailure) {
    super(`Approval rejected: ${reason.replace(/_/g, " ")}`);
    this.name = "ApprovalError";
  }
}

export class ApprovalAuthority {
  readonly #key: Buffer;
  readonly #used = new Set<string>();

  constructor(
    private readonly now: () => Date = () => new Date(),
    private readonly ttlMs = 2 * 60_000,
    key: Buffer = randomBytes(32),
  ) {
    this.#key = key;
  }

  grant(proposalId: string, digest: string, channel: Approval["channel"]): Approval {
    const nonce = randomBytes(16).toString("hex");
    const expiresAt = new Date(this.now().getTime() + this.ttlMs).toISOString();
    const base = { proposalId, digest, nonce, expiresAt, channel };
    return { ...base, mac: this.#mac(base) };
  }

  /**
   * Verifies the approval against the proposal *as it is now* and burns it. Synchronous by
   * design: check-and-consume cannot interleave with another execute call.
   */
  consume(approval: Approval, proposalId: string, currentDigest: string): void {
    const { mac, ...base } = approval;
    const expected = Buffer.from(this.#mac(base), "hex");
    const given = Buffer.from(mac, "hex");
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
      throw new ApprovalError("bad_signature");
    }
    if (approval.proposalId !== proposalId) throw new ApprovalError("wrong_proposal");
    if (approval.digest !== currentDigest) throw new ApprovalError("digest_mismatch");
    if (Date.parse(approval.expiresAt) <= this.now().getTime()) throw new ApprovalError("expired");
    if (this.#used.has(approval.nonce)) throw new ApprovalError("already_used");
    this.#used.add(approval.nonce);
  }

  #mac(base: Omit<Approval, "mac">): string {
    return createHmac("sha256", this.#key)
      .update([base.proposalId, base.digest, base.nonce, base.expiresAt, base.channel].join("\n"))
      .digest("hex");
  }
}
