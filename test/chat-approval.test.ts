import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { describe, expect, it } from "vitest";
import { ChatApprover, MAX_FAILURES } from "../src/approvers/ChatApprover.js";
import { FakeMercuryClient } from "../src/client/FakeMercuryClient.js";
import { DEFAULT_POLICY } from "../src/policy.js";
import { Redactor } from "../src/security/redact.js";
import { Secret } from "../src/security/secret.js";
import {
  base32Decode,
  base32Encode,
  generateTotpSecret,
  totpCode,
  totpStep,
} from "../src/security/totp.js";
import { createServer } from "../src/server.js";

/**
 * Approving in the chat, for clients that don't show MCP approval boxes (the grokbot case).
 * The "user" holds an authenticator app; the "model" can only call tools and relay replies.
 */
const SECRET_B32 = generateTotpSecret();
const KEY = base32Decode(SECRET_B32);
const T0 = new Date("2026-12-18T12:00:00Z");

function setup(opts: { clientDeclaresElicitation?: boolean } = {}) {
  let now = new Date(T0);
  const clock = () => now;
  const tick = (seconds: number) => {
    now = new Date(now.getTime() + seconds * 1000);
  };
  /** What the user's phone shows right now. */
  const phone = () => totpCode(KEY, totpStep(now));
  const fake = new FakeMercuryClient();
  const redactor = new Redactor();
  const secret = new Secret(SECRET_B32);
  redactor.track(secret);
  const { server } = createServer({
    client: fake,
    policy: DEFAULT_POLICY,
    redactor,
    fallbackApprover: null,
    chatApprover: new ChatApprover(secret, clock),
    writesEnabled: true,
    now: clock,
  });
  return { server, fake, tick, phone, opts };
}

async function connect(s: ReturnType<typeof setup>) {
  const elicitations: string[] = [];
  const client = new Client(
    { name: "grokbot-like", version: "1" },
    { capabilities: s.opts.clientDeclaresElicitation ? { elicitation: { form: {} } } : {} },
  );
  if (s.opts.clientDeclaresElicitation) {
    // Declares support, but nothing ever reaches the user: like the report from grokbot.
    client.setRequestHandler(ElicitRequestSchema, async (req) => {
      elicitations.push(req.params.message);
      return { action: "cancel" };
    });
  }
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([s.server.connect(a), client.connect(b)]);
  const outputs: string[] = [];
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const res = (await client.callTool({ name, arguments: args })) as {
      content: Array<{ text: string }>;
    };
    const text = res.content.map((c) => c.text).join("\n");
    outputs.push(text);
    return text;
  };
  return { call, elicitations, outputs };
}

const idOf = (t: string) => /proposal_id: (\S+)/.exec(t)?.[1] ?? "";
const codeOf = (t: string) => /\b([0-9A-F]{4}-[0-9A-F]{4})\b/.exec(t)?.[1] ?? "";
const propose = (call: (n: string, a?: Record<string, unknown>) => Promise<string>) =>
  call("propose_transfer", { from: "acc_ops", to: "rcp_wf", amount: "25" });

describe("authenticator codes (RFC 6238)", () => {
  it("matches the RFC test vector", () => {
    const key = Buffer.from("12345678901234567890");
    expect(totpCode(key, totpStep(new Date(59_000)))).toBe("287082");
    expect(totpCode(key, totpStep(new Date(1_111_111_109_000)))).toBe("081804");
  });
  it("base32 round-trips", () => {
    const buf = Buffer.from("any secret bytes!!");
    expect(base32Decode(base32Encode(buf))).toEqual(buf);
  });
});

describe("approving in chat", () => {
  it("the card tells the user how to approve, and nothing runs without a reply", async () => {
    const s = setup();
    const { call } = await connect(s);
    const card = await propose(call);
    expect(card).toContain("6-digit code from their authenticator app");
    const out = await call("execute_proposal", { proposal_id: idOf(card) });
    expect(out).toMatch(/status: awaiting_approval/);
    expect(s.fake.writes).toHaveLength(0);
  });

  it("card code + the phone's code approves that card, once", async () => {
    const s = setup();
    const { call } = await connect(s);
    const card = await propose(call);
    s.tick(30);
    const reply = `yes ${codeOf(card)} ${s.phone()}`;
    const out = await call("execute_proposal", { proposal_id: idOf(card), approval: reply });
    expect(out).toMatch(/status: pending_mercury_approval/);
    expect(s.fake.writes).toHaveLength(1);
    // Same reply again on the same card: already executed.
    const again = await call("execute_proposal", { proposal_id: idOf(card), approval: reply });
    expect(again).toMatch(/already executed/);
    expect(s.fake.writes).toHaveLength(1);
  });

  it("the model can't approve: it can copy the card code, but not make up the phone's code", async () => {
    const s = setup();
    const { call } = await connect(s);
    const card = await propose(call);
    s.tick(30);
    for (const forged of [
      `${codeOf(card)}`,
      `${codeOf(card)} 000000`,
      "approve",
      "yes, approved",
    ]) {
      const out = await call("execute_proposal", { proposal_id: idOf(card), approval: forged });
      expect(out).toMatch(/status: awaiting_approval/);
    }
    expect(s.fake.writes).toHaveLength(0);
  });

  it("a reply for one card can't approve another", async () => {
    const s = setup();
    const { call } = await connect(s);
    const a = await propose(call);
    const b = await call("propose_transfer", { from: "acc_ops", to: "rcp_wf", amount: "99" });
    s.tick(30);
    const out = await call("execute_proposal", {
      proposal_id: idOf(b),
      approval: `${codeOf(a)} ${s.phone()}`,
    });
    expect(out).toMatch(/doesn't include this card's code/);
    expect(s.fake.writes).toHaveLength(0);
  });

  it("a used phone code can't be replayed onto a new card", async () => {
    const s = setup();
    const { call } = await connect(s);
    const a = await propose(call);
    s.tick(30);
    const otp = s.phone();
    await call("execute_proposal", { proposal_id: idOf(a), approval: `${codeOf(a)} ${otp}` });
    expect(s.fake.writes).toHaveLength(1);
    const b = await call("propose_transfer", { from: "acc_ops", to: "rcp_wf", amount: "26" });
    const out = await call("execute_proposal", {
      proposal_id: idOf(b),
      approval: `${codeOf(b)} ${otp}`,
    });
    expect(out).toMatch(/already used/);
    expect(s.fake.writes).toHaveLength(1);
    // The next code from the phone works.
    s.tick(30);
    const ok = await call("execute_proposal", {
      proposal_id: idOf(b),
      approval: `${codeOf(b)} ${s.phone()}`,
    });
    expect(ok).toMatch(/status: pending_mercury_approval/);
  });

  it("a code from before the server started never works", async () => {
    const s = setup();
    const before = s.phone(); // shown on the phone at startup time
    const { call } = await connect(s);
    const card = await propose(call);
    const out = await call("execute_proposal", {
      proposal_id: idOf(card),
      approval: `${codeOf(card)} ${before}`,
    });
    expect(out).toMatch(/before the server started/);
    expect(s.fake.writes).toHaveLength(0);
  });

  it(`locks after ${MAX_FAILURES} wrong codes, so guessing doesn't work`, async () => {
    const s = setup();
    const { call } = await connect(s);
    const card = await propose(call);
    s.tick(30);
    const right = s.phone();
    const wrong = right === "111111" ? "222222" : "111111";
    for (let i = 0; i < MAX_FAILURES; i++) {
      await call("execute_proposal", {
        proposal_id: idOf(card),
        approval: `${codeOf(card)} ${wrong}`,
      });
    }
    const locked = await call("execute_proposal", {
      proposal_id: idOf(card),
      approval: `${codeOf(card)} ${right}`,
    });
    expect(locked).toMatch(/locked/);
    expect(s.fake.writes).toHaveLength(0);
  });

  it("with chat set up, a client that only claims to show approval boxes is never relied on", async () => {
    const s = setup({ clientDeclaresElicitation: true });
    const { call, elicitations } = await connect(s);
    const card = await propose(call);
    s.tick(30);
    const out = await call("execute_proposal", {
      proposal_id: idOf(card),
      approval: `${codeOf(card)} ${s.phone()}`,
    });
    expect(out).toMatch(/status: pending_mercury_approval/);
    expect(elicitations).toHaveLength(0);
  });

  it("the authenticator secret never appears in any output", async () => {
    const s = setup();
    const { call, outputs } = await connect(s);
    const card = await propose(call);
    await call("execute_proposal", { proposal_id: idOf(card), approval: `leak ${SECRET_B32}` });
    expect(outputs.join("\n")).not.toContain(SECRET_B32);
  });
});
