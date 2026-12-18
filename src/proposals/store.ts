import type { MovementResult } from "../client/MercuryClient.js";
import type { Approval } from "./approval.js";
import { digestProposal, type Proposal } from "./proposal.js";

/**
 * pending ──approve──▶ approved ──execute──▶ executing ──▶ executed
 *    │                    │                       └──────▶ failed ──(re-approve)──▶ approved
 *    ├──cancel──▶ cancelled                                  (same idempotency key: Mercury dedupes)
 *    └──ttl─────▶ expired
 */
export type ProposalState =
  "pending" | "approved" | "executing" | "executed" | "failed" | "cancelled" | "expired";

export interface ProposalRecord {
  proposal: Proposal;
  /** Digest computed at creation. */
  digest: string;
  state: ProposalState;
  approval: Approval | null;
  result: MovementResult | null;
  error: string | null;
  history: Array<{ at: string; state: ProposalState; note?: string }>;
}

const TRANSITIONS: Record<ProposalState, ProposalState[]> = {
  pending: ["approved", "cancelled", "expired"],
  approved: ["executing", "cancelled", "expired"],
  executing: ["executed", "failed"],
  failed: ["approved", "cancelled", "expired"],
  executed: [],
  cancelled: [],
  expired: [],
};

export class ProposalStore {
  readonly #records = new Map<string, ProposalRecord>();

  constructor(private readonly now: () => Date = () => new Date()) {}

  add(proposal: Proposal): ProposalRecord {
    if (this.#records.has(proposal.id)) throw new Error("Duplicate proposal id");
    const record: ProposalRecord = {
      // Stored as a frozen deep copy: callers cannot mutate what was digested.
      proposal: deepFreeze(structuredClone(proposal)),
      digest: digestProposal(proposal),
      state: "pending",
      approval: null,
      result: null,
      error: null,
      history: [{ at: this.now().toISOString(), state: "pending" }],
    };
    this.#records.set(proposal.id, record);
    return record;
  }

  get(id: string): ProposalRecord | undefined {
    const r = this.#records.get(id);
    if (r && isLive(r.state) && Date.parse(r.proposal.expiresAt) <= this.now().getTime()) {
      this.transition(r, "expired");
    }
    return r;
  }

  list(): ProposalRecord[] {
    return [...this.#records.keys()].map((id) => this.get(id) as ProposalRecord);
  }

  transition(r: ProposalRecord, to: ProposalState, note?: string): void {
    if (!TRANSITIONS[r.state].includes(to)) {
      throw new Error(`Proposal ${r.proposal.id} cannot go from ${r.state} to ${to}`);
    }
    r.state = to;
    r.history.push({ at: this.now().toISOString(), state: to, ...(note ? { note } : {}) });
  }

  /** Test-only: simulate storage tampering / a bug that edits a proposal after approval. */
  unsafeReplaceForTest(id: string, proposal: Proposal): void {
    const r = this.#records.get(id);
    if (r) r.proposal = proposal;
  }
}

function isLive(s: ProposalState): boolean {
  return s === "pending" || s === "approved" || s === "failed";
}

function deepFreeze<T>(o: T): T {
  if (o && typeof o === "object") {
    for (const v of Object.values(o)) deepFreeze(v);
    Object.freeze(o);
  }
  return o;
}
