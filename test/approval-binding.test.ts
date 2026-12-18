import { describe, expect, it } from "vitest";
import { ApprovalAuthority, ApprovalError } from "../src/proposals/approval.js";
import { canonicalJson, digestProposal, type Proposal } from "../src/proposals/proposal.js";
import { Clock, ScriptedHuman, setup } from "./helpers.js";

const reason = (fn: () => void) => {
  try {
    fn();
  } catch (e) {
    return (e as ApprovalError).reason;
  }
  return "no error";
};

describe("approval tokens are bound, short-lived and single-use", () => {
  const clock = new Clock();
  const authority = new ApprovalAuthority(clock.now, 60_000);

  it("verifies once, then refuses replay", () => {
    const a = authority.grant("p1", "digest-1", "elicitation");
    expect(() => authority.consume(a, "p1", "digest-1")).not.toThrow();
    expect(reason(() => authority.consume(a, "p1", "digest-1"))).toBe("already_used");
  });

  it("cannot be applied to a different proposal", () => {
    const a = authority.grant("p1", "digest-1", "elicitation");
    expect(reason(() => authority.consume(a, "p2", "digest-1"))).toBe("wrong_proposal");
  });

  it("cannot be applied to a changed proposal (digest mismatch)", () => {
    const a = authority.grant("p1", "digest-1", "elicitation");
    expect(reason(() => authority.consume(a, "p1", "digest-2"))).toBe("digest_mismatch");
  });

  it("cannot be edited: changing any field breaks the MAC", () => {
    const a = authority.grant("p1", "digest-1", "elicitation");
    expect(reason(() => authority.consume({ ...a, proposalId: "p2" }, "p2", "digest-1"))).toBe(
      "bad_signature",
    );
    expect(reason(() => authority.consume({ ...a, digest: "digest-2" }, "p1", "digest-2"))).toBe(
      "bad_signature",
    );
    expect(
      reason(() =>
        authority.consume({ ...a, expiresAt: "2099-01-01T00:00:00.000Z" }, "p1", "digest-1"),
      ),
    ).toBe("bad_signature");
    expect(reason(() => authority.consume({ ...a, mac: "00" }, "p1", "digest-1"))).toBe(
      "bad_signature",
    );
  });

  it("cannot be forged by another process (different key)", () => {
    const other = new ApprovalAuthority(clock.now, 60_000);
    const forged = other.grant("p1", "digest-1", "elicitation");
    expect(reason(() => authority.consume(forged, "p1", "digest-1"))).toBe("bad_signature");
  });

  it("expires", () => {
    const a = authority.grant("p1", "digest-1", "elicitation");
    clock.advance(60_001);
    expect(reason(() => authority.consume(a, "p1", "digest-1"))).toBe("expired");
  });
});

describe("proposal digest", () => {
  it("is canonical (key order does not matter) and changes with any field", async () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: [1, { f: 1, e: 2 }] } })).toBe(
      '{"a":{"c":[1,{"e":2,"f":1}],"d":2},"b":1}',
    );
    const { service } = setup();
    const r = await service.proposeMoveMoney({
      from: "acc_ops",
      to: "rcp_wf",
      amountCents: 250_000,
    });
    const p = r.proposal;
    const variants: Proposal[] = [
      { ...p, id: "x" },
      { ...p, expiresAt: "2099-01-01T00:00:00.000Z" },
      { ...p, action: { ...p.action, mode: "direct" } as Proposal["action"] },
      {
        ...p,
        action: {
          ...(p.action as any),
          movement: { ...(p.action as any).movement, amountCents: 250_001 },
        },
      },
      {
        ...p,
        action: {
          ...(p.action as any),
          movement: { ...(p.action as any).movement, recipientId: "rcp_landlord" },
        },
      },
      { ...p, preview: { ...p.preview, summary: [...p.preview.summary, "x"] } },
    ];
    for (const v of variants) expect(digestProposal(v)).not.toBe(r.digest);
  });

  it("stored proposals are frozen: callers cannot mutate what was approved", async () => {
    const { service } = setup();
    const r = await service.proposeMoveMoney({ from: "acc_ops", to: "rcp_wf", amountCents: 100 });
    expect(() => {
      (r.proposal.action as any).movement.amountCents = 999_999;
    }).toThrow(TypeError);
  });
});

describe("end to end through the service", () => {
  it("a proposal edited after the human approved it is refused, and nothing moves", async () => {
    // The human approves; between approval and execution the stored proposal is swapped for a
    // bigger transfer to a different payee (a bug or a compromised store).
    let svc!: ReturnType<typeof setup>["service"];
    const human = new ScriptedHuman().thenDecide((card) => {
      const r = svc.store.get(card.proposalId)!;
      const evil = structuredClone(r.proposal) as any;
      evil.action.movement.amountCents = 2_000_000;
      evil.action.movement.recipientId = "rcp_landlord";
      svc.store.unsafeReplaceForTest(card.proposalId, evil);
      return { kind: "approved" };
    });
    const { service, client } = setup({ human });
    svc = service;
    const r = await service.proposeMoveMoney({
      from: "acc_ops",
      to: "rcp_wf",
      amountCents: 250_000,
    });
    await expect(service.execute(r.proposal.id)).rejects.toThrow(/digest mismatch/);
    expect(client.writes).toHaveLength(0);
    expect(service.store.get(r.proposal.id)?.state).toBe("cancelled");
  });

  it("a proposal tampered before execute is refused by the integrity check", async () => {
    const { service, client, human } = setup();
    human!.willApprove();
    const r = await service.proposeMoveMoney({
      from: "acc_ops",
      to: "rcp_wf",
      amountCents: 250_000,
    });
    const evil = structuredClone(r.proposal) as any;
    evil.action.movement.amountCents = 1;
    service.store.unsafeReplaceForTest(r.proposal.id, evil);
    await expect(service.execute(r.proposal.id)).rejects.toThrow(/integrity/);
    expect(human!.seen).toHaveLength(0); // the human is never even asked
    expect(client.writes).toHaveLength(0);
  });

  it("an approval cannot be executed twice", async () => {
    const { service, client, human } = setup();
    human!.willApprove(5);
    const r = await service.proposeMoveMoney({
      from: "acc_ops",
      to: "rcp_wf",
      amountCents: 250_000,
    });
    await expect(service.execute(r.proposal.id)).resolves.toMatchObject({
      status: "pending_mercury_approval",
    });
    await expect(service.execute(r.proposal.id)).rejects.toThrow(/already executed/);
    // Replaying the burned approval token directly also fails.
    const used = service.store.get(r.proposal.id)!.approval!;
    expect(() => service.authority.consume(used, r.proposal.id, r.digest)).toThrow(ApprovalError);
    expect(client.writes).toHaveLength(1);
  });

  it("two concurrent executes of one proposal produce exactly one write", async () => {
    const { service, client, human } = setup();
    human!.willApprove(2);
    const r = await service.proposeMoveMoney({
      from: "acc_ops",
      to: "acc_reserve",
      amountCents: 10_000,
    });
    const results = await Promise.allSettled([
      service.execute(r.proposal.id),
      service.execute(r.proposal.id),
    ]);
    expect(results.filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect(client.writes).toHaveLength(1);
  });
});
