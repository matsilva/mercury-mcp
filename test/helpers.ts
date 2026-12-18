import type { ApprovalCard, Approver, ApproverOutcome } from "../src/approvers/Approver.js";
import { FakeMercuryClient } from "../src/client/FakeMercuryClient.js";
import { DEFAULT_POLICY, type Policy } from "../src/policy.js";
import { ProposalService } from "../src/service.js";

/** Plays the human. Each request() pops the next scripted decision and records the card shown. */
export class ScriptedHuman implements Approver {
  readonly channel = "elicitation" as const;
  readonly seen: ApprovalCard[] = [];
  constructor(
    private decisions: Array<
      ApproverOutcome | ((card: ApprovalCard) => ApproverOutcome | Promise<ApproverOutcome>)
    > = [],
  ) {}
  willApprove(n = 1): this {
    for (let i = 0; i < n; i++) this.decisions.push({ kind: "approved" });
    return this;
  }
  thenDecide(
    d: ApproverOutcome | ((card: ApprovalCard) => ApproverOutcome | Promise<ApproverOutcome>),
  ): this {
    this.decisions.push(d);
    return this;
  }
  howToApprove(code: string): string {
    return `An approval box will ask them to type the code ${code}.`;
  }
  async request(card: ApprovalCard): Promise<ApproverOutcome> {
    this.seen.push(card);
    const next = this.decisions.shift();
    if (!next) return { kind: "declined", reason: "no scripted decision" };
    return typeof next === "function" ? next(card) : next;
  }
}

export class Clock {
  t = Date.parse("2026-12-17T12:00:00Z");
  now = () => new Date(this.t);
  advance(ms: number): void {
    this.t += ms;
  }
}

export function setup(opts: { policy?: Partial<Policy>; human?: ScriptedHuman | null } = {}) {
  const client = new FakeMercuryClient();
  const clock = new Clock();
  const human = opts.human === undefined ? new ScriptedHuman() : opts.human;
  const policy: Policy = { ...DEFAULT_POLICY, ...opts.policy };
  const service = new ProposalService({ client, policy, approver: human, now: clock.now });
  return { client, clock, human, policy, service };
}
