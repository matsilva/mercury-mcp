import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MercuryClientError } from "../src/client/MercuryClient.js";
import { ScriptedHuman, setup } from "./helpers.js";

describe("propose: a clear, complete confirmation card and no side effects", () => {
  it("Mercury → Wells Fargo top-up shows amount, masked source/destination, resulting balance and mode", async () => {
    const { service, client } = setup();
    const r = await service.proposeMoveMoney({
      from: "Ops Checking",
      to: "4821",
      amountCents: 250_000,
      note: "Dec top-up",
    });
    const card = service.card(r);
    expect(card).toContain("PROPOSED PAYMENT");
    expect(card).toContain("$2,500.00");
    expect(card).toContain("Ops Checking ••4410");
    expect(card).toContain("Wells Fargo Checking (me) ••4821");
    expect(card).toMatch(/\$18,240\.12 → \$15,740\.12/);
    expect(card).toContain("No money moves until an eligible approver approves it in Mercury");
    expect(card).toContain(service.code(r));
    expect(client.writes).toHaveLength(0);
  });

  it("internal transfers show both resulting balances", async () => {
    const { service } = setup();
    const card = service.card(
      await service.proposeMoveMoney({
        from: "acc_reserve",
        to: "acc_ops",
        amountCents: 1_000_000,
      }),
    );
    expect(card).toContain("PROPOSED TRANSFER");
    expect(card).toMatch(/Reserve Savings ••7702 +\$52,000\.00 → \$42,000\.00/);
    expect(card).toMatch(/Ops Checking ••4410 +\$18,240\.12 → \$28,240\.12/);
  });

  it("refuses unsafe proposals up front", async () => {
    const { service } = setup({ policy: { maxTransferCents: 500_000 } });
    await expect(
      service.proposeMoveMoney({ from: "acc_ops", to: "rcp_wf", amountCents: 500_001 }),
    ).rejects.toThrow(/limit/);
    await expect(
      setup().service.proposeMoveMoney({
        from: "acc_ops",
        to: "acc_reserve",
        amountCents: 1_824_013,
      }),
    ).rejects.toThrow(/Insufficient/);
    await expect(
      service.proposeMoveMoney({ from: "acc_ops", to: "acc_ops", amountCents: 100 }),
    ).rejects.toThrow(/same account/);
    await expect(
      service.proposeMoveMoney({ from: "acc_ops", to: "Some New Payee", amountCents: 100 }),
    ).rejects.toThrow(/existing Mercury recipients/);
    await expect(
      service.proposeMoveMoney({ from: "acc_ops", to: "rcp_wf", amountCents: 0 }),
    ).rejects.toThrow(/positive/);
    await expect(
      service.proposeMoveMoney({
        from: "acc_ops",
        to: "rcp_wf",
        amountCents: 100,
        paymentMethod: "domesticWire",
      }),
    ).rejects.toThrow(/not allowed/);
  });
});

describe("execute: only after the human approves that exact proposal", () => {
  it("request mode creates a Mercury approval request, keyed by the proposal id", async () => {
    const { service, client, human } = setup();
    human!.willApprove();
    const r = await service.proposeMoveMoney({
      from: "acc_ops",
      to: "rcp_wf",
      amountCents: 250_000,
    });
    const out = await service.execute(r.proposal.id);
    expect(out.status).toBe("pending_mercury_approval");
    expect(out.message).toMatch(/No money has moved yet/);
    expect(client.writes).toEqual([
      expect.objectContaining({ op: "moveMoney:payment:request", idempotencyKey: r.proposal.id }),
    ]);
    // The human saw the very same card the chat saw, bound to the same digest.
    expect(human!.seen[0]).toMatchObject({
      proposalId: r.proposal.id,
      digest: r.digest,
      text: service.card(r),
    });
    expect((await client.listAccounts())[0]?.availableCents).toBe(1_824_012); // nothing moved yet
  });

  it("direct mode moves (fake) money only after approval", async () => {
    const { service, client, human } = setup({ policy: { mode: "direct" } });
    human!.willApprove();
    const r = await service.proposeMoveMoney({
      from: "acc_reserve",
      to: "acc_ops",
      amountCents: 1_000_000,
    });
    expect((await client.listAccounts()).map((a) => a.availableCents)).toEqual([
      1_824_012, 5_200_000,
    ]);
    await expect(service.execute(r.proposal.id)).resolves.toMatchObject({ status: "executed" });
    expect((await client.listAccounts()).map((a) => a.availableCents)).toEqual([
      2_824_012, 4_200_000,
    ]);
  });

  it("decline (or a wrong code) executes nothing and kills the proposal", async () => {
    const { service, client } = setup({
      human: new ScriptedHuman().thenDecide({ kind: "declined", reason: "user chose decline" }),
    });
    const r = await service.proposeMoveMoney({ from: "acc_ops", to: "rcp_wf", amountCents: 100 });
    await expect(service.execute(r.proposal.id)).resolves.toMatchObject({ status: "declined" });
    await expect(service.execute(r.proposal.id)).rejects.toThrow(/cancelled/);
    expect(client.writes).toHaveLength(0);
  });

  it("with no human-facing approval channel, writes fail closed", async () => {
    const { service, client } = setup({ human: null });
    const r = await service.proposeMoveMoney({ from: "acc_ops", to: "rcp_wf", amountCents: 100 });
    await expect(service.execute(r.proposal.id)).rejects.toThrow(
      /No way to ask the user for approval/,
    );
    expect(client.writes).toHaveLength(0);
  });

  it("money movement ALWAYS needs a human, even when metadata approval is turned off", async () => {
    const { service, client } = setup({
      human: null,
      policy: { requireApprovalForMetadata: false },
    });
    const money = await service.proposeMoveMoney({
      from: "acc_ops",
      to: "rcp_wf",
      amountCents: 100,
    });
    await expect(service.execute(money.proposal.id)).rejects.toThrow(
      /No way to ask the user for approval/,
    );
    const meta = await service.proposeTransactionUpdate({
      transactionId: "txn_aws",
      category: "Cloud hosting",
    });
    await expect(service.execute(meta.proposal.id)).resolves.toMatchObject({ status: "executed" });
    expect(client.writes.map((w) => w.op)).toEqual(["updateTransaction"]);
  });

  it("pending → approved later (out-of-band channel) works, still single-use", async () => {
    const human = new ScriptedHuman()
      .thenDecide({ kind: "pending", message: "opened browser" })
      .thenDecide({ kind: "approved" });
    const { service, client } = setup({ human });
    const r = await service.proposeMoveMoney({ from: "acc_ops", to: "rcp_wf", amountCents: 100 });
    await expect(service.execute(r.proposal.id)).resolves.toMatchObject({
      status: "awaiting_approval",
    });
    expect(client.writes).toHaveLength(0);
    await expect(service.execute(r.proposal.id)).resolves.toMatchObject({
      status: "pending_mercury_approval",
    });
    expect(client.writes).toHaveLength(1);
  });
});

describe("freshness and expiry", () => {
  it("refuses if balances changed between proposal and approval", async () => {
    const { service, client, human } = setup();
    human!.willApprove();
    const r = await service.proposeMoveMoney({
      from: "acc_ops",
      to: "rcp_wf",
      amountCents: 250_000,
    });
    client.adjustBalance("acc_ops", -50_000); // a card swipe lands
    await expect(service.execute(r.proposal.id)).rejects.toThrow(/Balances changed/);
    expect(human!.seen).toHaveLength(0);
    expect(client.writes).toHaveLength(0);
  });

  it("refuses if balances changed while the human was deciding (TOCTOU)", async () => {
    let client!: ReturnType<typeof setup>["client"];
    const human = new ScriptedHuman().thenDecide(() => {
      client.adjustBalance("acc_ops", -1);
      return { kind: "approved" };
    });
    const s = setup({ human });
    client = s.client;
    const r = await s.service.proposeMoveMoney({
      from: "acc_ops",
      to: "rcp_wf",
      amountCents: 250_000,
    });
    await expect(s.service.execute(r.proposal.id)).rejects.toThrow(/Balances changed/);
    expect(client.writes).toHaveLength(0);
    expect(s.service.store.get(r.proposal.id)?.state).toBe("cancelled");
  });

  it("proposals expire", async () => {
    const { service, clock, human, client } = setup();
    human!.willApprove();
    const r = await service.proposeMoveMoney({ from: "acc_ops", to: "rcp_wf", amountCents: 100 });
    clock.advance(15 * 60_000 + 1);
    await expect(service.execute(r.proposal.id)).rejects.toThrow(/expired/);
    expect(client.writes).toHaveLength(0);
  });

  it("cancelled proposals can never execute", async () => {
    const { service, human, client } = setup();
    human!.willApprove();
    const r = await service.proposeMoveMoney({ from: "acc_ops", to: "rcp_wf", amountCents: 100 });
    service.cancel(r.proposal.id);
    await expect(service.execute(r.proposal.id)).rejects.toThrow(/cancelled/);
    expect(client.writes).toHaveLength(0);
  });
});

describe("failure and retry", () => {
  it("a failed execution needs a fresh approval to retry, and reuses the idempotency key", async () => {
    const { service, client, human } = setup({ policy: { mode: "direct" } });
    human!.willApprove(2);
    const r = await service.proposeMoveMoney({
      from: "acc_reserve",
      to: "acc_ops",
      amountCents: 10_000,
    });
    client.failNextWrite = new MercuryClientError("timeout", true);
    await expect(service.execute(r.proposal.id)).rejects.toThrow(/retry/);
    expect(service.store.get(r.proposal.id)?.state).toBe("failed");
    await expect(service.execute(r.proposal.id)).resolves.toMatchObject({ status: "executed" });
    expect(human!.seen).toHaveLength(2);
    expect(client.writes.map((w) => w.idempotencyKey)).toEqual([r.proposal.id]);
  });
});

describe("metadata writes go through the same gate", () => {
  it("note + category update", async () => {
    const { service, client, human } = setup();
    human!.willApprove();
    const r = await service.proposeTransactionUpdate({
      transactionId: "txn_aws",
      note: "staging cluster",
      category: "cloud hosting",
    });
    expect(service.card(r)).toMatch(/Note: +"" → "staging cluster"/);
    expect(service.card(r)).toContain("Category:    → Cloud hosting");
    expect(client.writes).toHaveLength(0);
    await service.execute(r.proposal.id);
    expect(client.transactions.find((t) => t.id === "txn_aws")).toMatchObject({
      note: "staging cluster",
      categoryId: "cat_cloud",
    });
  });

  it("receipt: refuses if the file changes after approval", async () => {
    const dir = mkdtempSync(join(tmpdir(), "receipt-"));
    const file = join(dir, "aws.pdf");
    writeFileSync(file, "%PDF-1.7 receipt v1");
    const human = new ScriptedHuman().thenDecide(() => {
      writeFileSync(file, "%PDF-1.7 something else");
      return { kind: "approved" };
    });
    const { service, client } = setup({ human });
    const r = await service.proposeReceipt({ transactionId: "txn_aws", filePath: file });
    await expect(service.execute(r.proposal.id)).rejects.toThrow(/receipt file changed/);
    expect(client.writes).toHaveLength(0);
  });

  it("receipt: only PDFs/images, only under the configured root", async () => {
    const dir = mkdtempSync(join(tmpdir(), "receipt-"));
    writeFileSync(join(dir, "id_rsa"), "-----BEGIN KEY-----");
    const { service } = setup({ policy: { receiptRoot: join(dir, "receipts") } });
    await expect(
      service.proposeReceipt({ transactionId: "txn_aws", filePath: join(dir, "id_rsa") }),
    ).rejects.toThrow(/PDF or image/);
    mkdirSync(join(dir, "receipts"));
    writeFileSync(join(dir, "x.pdf"), "%PDF");
    await expect(
      service.proposeReceipt({ transactionId: "txn_aws", filePath: join(dir, "x.pdf") }),
    ).rejects.toThrow(/must live under/);
    writeFileSync(join(dir, "receipts", "ok.pdf"), "%PDF");
    await expect(
      service.proposeReceipt({
        transactionId: "txn_aws",
        filePath: join(dir, "receipts", "ok.pdf"),
      }),
    ).resolves.toBeTruthy();
  });
});
