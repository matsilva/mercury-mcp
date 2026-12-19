import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it } from "vitest";
import { ChatApprover } from "../src/approvers/ChatApprover.js";
import { FakeMercuryClient } from "../src/client/FakeMercuryClient.js";
import { DEFAULT_POLICY } from "../src/policy.js";
import { Redactor } from "../src/security/redact.js";
import { Secret } from "../src/security/secret.js";
import { base32Decode, generateTotpSecret, totpCode, totpStep } from "../src/security/totp.js";
import { CARD_TOKEN_META, CARD_URI, createServer } from "../src/server.js";
import { inlineBundle } from "../src/ui/cardView.js";

/**
 * The approval card (MCP Apps). The chat app renders propose_* results as a card; its Approve
 * button calls approve_from_card, which the chat app hides from the model.
 */
const SECRET_B32 = generateTotpSecret();
const KEY = base32Decode(SECRET_B32);
const T0 = new Date("2026-12-18T12:00:00Z");
const UI_CAPS = {
  extensions: { "io.modelcontextprotocol/ui": { mimeTypes: [RESOURCE_MIME_TYPE] } },
};

type Result = {
  content: Array<{ type: string; text: string }>;
  structuredContent?: Record<string, unknown>;
  _meta?: Record<string, unknown>;
  isError?: boolean;
};

async function setup(opts: { rendersCards?: boolean; authenticator?: boolean } = {}) {
  let now = new Date(T0);
  const clock = () => now;
  const tick = (s: number) => {
    now = new Date(now.getTime() + s * 1000);
  };
  const phone = () => totpCode(KEY, totpStep(now));
  const fake = new FakeMercuryClient();
  const redactor = new Redactor();
  const { server } = createServer({
    client: fake,
    policy: DEFAULT_POLICY,
    redactor,
    fallbackApprover: null,
    chatApprover: opts.authenticator ? new ChatApprover(new Secret(SECRET_B32), clock) : null,
    writesEnabled: true,
    now: clock,
  });
  const client = new Client(
    { name: "card-host", version: "1" },
    { capabilities: opts.rendersCards === false ? {} : UI_CAPS },
  );
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await client.callTool({ name, arguments: args })) as Result;
  const propose = (amount = "25") =>
    call("propose_transfer", { from: "acc_ops", to: "rcp_wf", amount });
  const idOf = (r: Result) => String(r.structuredContent?.proposalId);
  const tokenOf = (r: Result) => String(r._meta?.[CARD_TOKEN_META]);
  const textOf = (r: Result) => r.content.map((c) => c.text).join("\n");
  return { client, call, propose, idOf, tokenOf, textOf, fake, tick, phone };
}

describe("approval card (MCP Apps)", () => {
  it("propose tools point at the card, and the approve button is app-only", async () => {
    const s = await setup();
    const { tools } = await s.client.listTools();
    const byName = Object.fromEntries(tools.map((t) => [t.name, t]));
    for (const name of [
      "propose_transfer",
      "propose_transaction_update",
      "propose_receipt_attachment",
    ])
      expect(byName[name]?._meta).toMatchObject({ ui: { resourceUri: CARD_URI } });
    expect(byName.approve_from_card?._meta).toMatchObject({ ui: { visibility: ["app"] } });
  });

  it("chat apps that don't render cards never see the approve button", async () => {
    const s = await setup({ rendersCards: false });
    const { tools } = await s.client.listTools();
    expect(tools.map((t) => t.name)).not.toContain("approve_from_card");
  });

  it("the card is self-contained HTML served as an MCP App", async () => {
    const s = await setup();
    const res = await s.client.readResource({ uri: CARD_URI });
    const c = res.contents[0] as { mimeType: string; text: string };
    expect(c.mimeType).toBe(RESOURCE_MIME_TYPE);
    expect(c.text).toContain("const App = ");
    expect(c.text).not.toMatch(/<script[^>]+src=/);
    expect(c.text).toContain("approve_from_card");
  });

  it("the card gets the data it draws; the token goes only in _meta, never in model text", async () => {
    const s = await setup();
    const r = await s.propose();
    expect(r.structuredContent).toMatchObject({
      approveOnCard: true,
      needsAuthenticator: false,
      balances: expect.any(Array),
    });
    expect(r.structuredContent?.rows).toContainEqual({ label: "Amount", value: "$25.00" });
    const token = s.tokenOf(r);
    expect(token.length).toBeGreaterThan(20);
    expect(s.textOf(r)).not.toContain(token);
    expect(JSON.stringify(r.structuredContent)).not.toContain(token);
    expect(s.textOf(r)).toMatch(/approves on the card/);
  });

  it("the model calling execute_proposal can't approve; it waits for the card", async () => {
    const s = await setup();
    const r = await s.propose();
    const out = await s.call("execute_proposal", {
      proposal_id: s.idOf(r),
      approval: "approved",
    });
    expect(s.textOf(out)).toMatch(/status: awaiting_approval/);
    expect(s.fake.writes).toHaveLength(0);
  });

  it("pressing Approve executes that proposal once", async () => {
    const s = await setup();
    const r = await s.propose();
    const press = () =>
      s.call("approve_from_card", { proposal_id: s.idOf(r), card_token: s.tokenOf(r) });
    const out = await press();
    expect(out.structuredContent).toMatchObject({ status: "pending_mercury_approval" });
    expect(s.fake.writes).toHaveLength(1);
    const again = await press();
    expect(again.isError).toBe(true);
    expect(s.fake.writes).toHaveLength(1);
  });

  it("a wrong token, or one card's token on another card, approves nothing", async () => {
    const s = await setup();
    const a = await s.propose("25");
    const b = await s.propose("30");
    for (const card_token of ["", "AAAA", s.tokenOf(a).replace(/^./, "x")]) {
      const out = await s.call("approve_from_card", { proposal_id: s.idOf(a), card_token });
      expect(out.isError).toBe(true);
    }
    const swapped = await s.call("approve_from_card", {
      proposal_id: s.idOf(b),
      card_token: s.tokenOf(a),
    });
    expect(swapped.isError).toBe(true);
    expect(s.fake.writes).toHaveLength(0);
  });

  it("with an authenticator set up, the card also needs the phone's code", async () => {
    const s = await setup({ authenticator: true });
    const r = await s.propose();
    expect(r.structuredContent).toMatchObject({ needsAuthenticator: true });
    s.tick(30);
    const base = { proposal_id: s.idOf(r), card_token: s.tokenOf(r) };
    const missing = await s.call("approve_from_card", base);
    expect(missing.structuredContent).toMatchObject({ status: "awaiting_approval" });
    const wrong = await s.call("approve_from_card", { ...base, authenticator_code: "000000" });
    expect(wrong.structuredContent).toMatchObject({ status: "awaiting_approval" });
    expect(s.fake.writes).toHaveLength(0);
    // A mistyped code doesn't burn the card: the right one still works.
    const ok = await s.call("approve_from_card", { ...base, authenticator_code: s.phone() });
    expect(ok.structuredContent).toMatchObject({ status: "pending_mercury_approval" });
    expect(s.fake.writes).toHaveLength(1);
  });

  it("if the card doesn't show up, approving by chat reply still works", async () => {
    const s = await setup({ authenticator: true });
    const r = await s.propose();
    s.tick(30);
    const out = await s.call("execute_proposal", {
      proposal_id: s.idOf(r),
      approval: `${r.structuredContent?.code} ${s.phone()}`,
    });
    expect(s.textOf(out)).toMatch(/status: pending_mercury_approval/);
    expect(s.fake.writes).toHaveLength(1);
  });

  it("inlines the MCP Apps bundle safely", () => {
    expect(inlineBundle("var a=1;export{a as App};")).toContain("const App = a;");
    expect(() => inlineBundle("var a=1;export{a as Other};")).toThrow();
  });
});
