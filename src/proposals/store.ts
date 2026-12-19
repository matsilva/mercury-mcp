import type { MovementResult } from "../client/MercuryClient.js";
import type { StateDir } from "../state/StateDir.js";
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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * In memory by default. With a StateDir, every server process on the machine sees the same
 * proposals, and each state change is a compare-and-swap under a lock: a process can only move
 * a proposal on from the state it last saw, so two processes can't both run it.
 */
export class ProposalStore {
  readonly #records = new Map<string, ProposalRecord>();

  constructor(
    private readonly now: () => Date = () => new Date(),
    private readonly disk: StateDir | null = null,
  ) {}

  add(proposal: Proposal): ProposalRecord {
    if (this.#records.has(proposal.id) || (this.disk && this.#load(proposal.id)))
      throw new Error("Duplicate proposal id");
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
    this.disk?.createJson(fileOf(proposal.id), record);
    this.#records.set(proposal.id, record);
    return record;
  }

  get(id: string): ProposalRecord | undefined {
    // With shared state, always read the latest: another process may have moved it on.
    const r = this.disk ? this.#load(id) : this.#records.get(id);
    if (r && isLive(r.state) && Date.parse(r.proposal.expiresAt) <= this.now().getTime()) {
      this.transition(r, "expired");
    }
    return r;
  }

  list(): ProposalRecord[] {
    const ids = this.disk
      ? this.disk.list("proposals").map((f) => f.replace(/\.json$/, ""))
      : [...this.#records.keys()];
    return ids.map((id) => this.get(id)).filter((r): r is ProposalRecord => Boolean(r));
  }

  transition(r: ProposalRecord, to: ProposalState, note?: string): void {
    if (!TRANSITIONS[r.state].includes(to)) {
      throw new Error(`Proposal ${r.proposal.id} cannot go from ${r.state} to ${to}`);
    }
    const apply = () => {
      r.state = to;
      r.history.push({ at: this.now().toISOString(), state: to, ...(note ? { note } : {}) });
    };
    const disk = this.disk;
    if (!disk) {
      apply();
      return;
    }
    disk.withLock(`proposal:${r.proposal.id}`, () => {
      const current = disk.readJson<ProposalRecord>(fileOf(r.proposal.id));
      if (!current) throw new Error("No such proposal.");
      if (current.state !== r.state)
        throw new Error(`This proposal was changed elsewhere: it is now ${current.state}.`);
      apply();
      disk.writeJson(fileOf(r.proposal.id), r);
    });
  }

  /** Forget finished proposals a day after they expire. */
  prune(): void {
    if (!this.disk) return;
    const cutoff = this.now().getTime() - 24 * 3600_000;
    for (const r of this.list()) {
      if (!isLive(r.state) && Date.parse(r.proposal.expiresAt) < cutoff) {
        this.disk.remove(fileOf(r.proposal.id));
        this.disk.remove(`cards/${r.proposal.id.toLowerCase()}.json`);
      }
    }
  }

  /** Test-only: simulate storage tampering / a bug that edits a proposal after approval. */
  unsafeReplaceForTest(id: string, proposal: Proposal): void {
    const r = this.#records.get(id);
    if (r) r.proposal = proposal;
    if (this.disk) {
      const d = this.#load(id);
      if (d) this.disk.writeJson(fileOf(id), { ...d, proposal });
    }
  }

  #load(id: string): ProposalRecord | undefined {
    if (!UUID.test(id) || !this.disk) return undefined;
    const r = this.disk.readJson<ProposalRecord>(fileOf(id));
    if (!r) return undefined;
    r.proposal = deepFreeze(r.proposal);
    return r;
  }
}

function fileOf(id: string): string {
  if (!UUID.test(id)) throw new Error("Invalid proposal id");
  return `proposals/${id.toLowerCase()}.json`;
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
