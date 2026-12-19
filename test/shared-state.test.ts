import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, describe, expect, it } from "vitest";
import { ChatApprover } from "../src/approvers/ChatApprover.js";
import { FakeMercuryClient } from "../src/client/FakeMercuryClient.js";
import { DEFAULT_POLICY } from "../src/policy.js";
import { ProposalStore } from "../src/proposals/store.js";
import { Redactor } from "../src/security/redact.js";
import { Secret } from "../src/security/secret.js";
import { base32Decode, generateTotpSecret, totpCode, totpStep } from "../src/security/totp.js";
import { CARD_TOKEN_META, createServer } from "../src/server.js";
import { StateDir } from "../src/state/StateDir.js";

/**
 * Some chat apps (grokbot's, in the go-live test) start a NEW server process for the card's
 * tool calls. Each "process" here is its own createServer with its own fake Mercury and
 * approvers, sharing only the state directory, like two processes on one machine.
 */
const SECRET_B32 = generateTotpSecret();
const KEY = base32Decode(SECRET_B32);
const UI_CAPS = {
  extensions: { "io.modelcontextprotocol/ui": { mimeTypes: [RESOURCE_MIME_TYPE] } },
};
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

type Result = {
  content: Array<{ text: string }>;
  structuredContent?: Record<string, unknown>;
  _meta?: Record<string, unknown>;
  isError?: boolean;
};

function machine(opts: { authenticator?: boolean } = {}) {
  const root = mkdtempSync(join(tmpdir(), "mercury-mcp-state-"));
  dirs.push(root);
  let now = new Date();
  const clock = () => now;
  const tick = (s: number) => {
    now = new Date(now.getTime() + s * 1000);
  };
  const phone = () => totpCode(KEY, totpStep(now));
  const writes: unknown[] = [];

  /** Start one server process on this machine. */
  async function process() {
    const state = new StateDir(root);
    const fake = new FakeMercuryClient();
    const { server } = createServer({
      client: fake,
      policy: DEFAULT_POLICY,
      redactor: new Redactor(),
      fallbackApprover: null,
      chatApprover: opts.authenticator
        ? new ChatApprover(new Secret(SECRET_B32), clock, state)
        : null,
      writesEnabled: true,
      store: new ProposalStore(clock, state),
      state,
      now: clock,
    });
    const client = new Client({ name: "chat-app", version: "1" }, { capabilities: UI_CAPS });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const r = (await client.callTool({ name, arguments: args })) as Result;
      return r;
    };
    // Count Mercury writes across every process.
    const orig = fake.moveMoney.bind(fake);
    fake.moveMoney = async (...a: Parameters<typeof orig>) => {
      writes.push(a);
      return orig(...a);
    };
    return { call };
  }
  return { process, tick, phone, writes };
}

const proposeIn = async (p: {
  call: (n: string, a?: Record<string, unknown>) => Promise<Result>;
}) => {
  const r = await p.call("propose_transfer", { from: "acc_ops", to: "rcp_wf", amount: "25" });
  return {
    id: String(r.structuredContent?.proposalId),
    token: String(r._meta?.[CARD_TOKEN_META]),
    code: String(r.structuredContent?.code),
  };
};
const text = (r: Result) => r.content.map((c) => c.text).join("\n");

describe("approval state shared across server processes", () => {
  it("a card press handled by a new process approves what the first one proposed", async () => {
    const m = machine();
    const first = await m.process();
    const card = await proposeIn(first);
    const second = await m.process();
    const out = await second.call("approve_from_card", {
      proposal_id: card.id,
      card_token: card.token,
    });
    expect(out.structuredContent).toMatchObject({ status: "pending_mercury_approval" });
    expect(m.writes).toHaveLength(1);
    // The first process sees it as done too.
    expect(text(await first.call("get_proposal", { proposal_id: card.id }))).toMatch(
      /State: executed/,
    );
  });

  it("cancel in one process holds in every process", async () => {
    const m = machine();
    const first = await m.process();
    const card = await proposeIn(first);
    const second = await m.process();
    await second.call("cancel_proposal", { proposal_id: card.id });
    expect(text(await first.call("get_proposal", { proposal_id: card.id }))).toMatch(
      /State: cancelled/,
    );
    const out = await first.call("approve_from_card", {
      proposal_id: card.id,
      card_token: card.token,
    });
    expect(out.isError).toBe(true);
    expect(m.writes).toHaveLength(0);
  });

  it("a card press can't run twice, even from two processes", async () => {
    const m = machine();
    const first = await m.process();
    const card = await proposeIn(first);
    const others = await Promise.all([m.process(), m.process(), m.process()]);
    const results = await Promise.all(
      others.map((p) =>
        p.call("approve_from_card", { proposal_id: card.id, card_token: card.token }),
      ),
    );
    expect(
      results.filter((r) => r.structuredContent?.status === "pending_mercury_approval"),
    ).toHaveLength(1);
    expect(m.writes).toHaveLength(1);
  });

  it("a fresh process accepts the code showing now, and a used code can't be replayed in another", async () => {
    const m = machine({ authenticator: true });
    const first = await m.process();
    const a = await proposeIn(first);
    const b = await proposeIn(first);
    const second = await m.process(); // started just now, like a per-call process
    const code = m.phone();
    const ok = await second.call("approve_from_card", {
      proposal_id: a.id,
      card_token: a.token,
      authenticator_code: code,
    });
    expect(ok.structuredContent).toMatchObject({ status: "pending_mercury_approval" });
    const third = await m.process();
    const replay = await third.call("approve_from_card", {
      proposal_id: b.id,
      card_token: b.token,
      authenticator_code: code,
    });
    expect(replay.structuredContent).toMatchObject({ status: "awaiting_approval" });
    expect(String(replay.structuredContent?.message)).toMatch(/already used/);
    expect(m.writes).toHaveLength(1);
    // The next code works.
    m.tick(30);
    const next = await third.call("approve_from_card", {
      proposal_id: b.id,
      card_token: b.token,
      authenticator_code: m.phone(),
    });
    expect(next.structuredContent).toMatchObject({ status: "pending_mercury_approval" });
  });

  it("wrong-code lockout counts across processes", async () => {
    const m = machine({ authenticator: true });
    const first = await m.process();
    const card = await proposeIn(first);
    let last: Result | null = null;
    for (let i = 0; i < 5; i++) {
      const p = await m.process();
      last = await p.call("approve_from_card", {
        proposal_id: card.id,
        card_token: card.token,
        authenticator_code: "000000",
      });
    }
    expect(String(last?.structuredContent?.message)).toMatch(/locked/);
    const fresh = await m.process();
    const blocked = await fresh.call("approve_from_card", {
      proposal_id: card.id,
      card_token: card.token,
      authenticator_code: m.phone(),
    });
    expect(String(blocked.structuredContent?.message)).toMatch(/locked/);
    expect(m.writes).toHaveLength(0);
  });

  it("state files are owner-only and hold no token", async () => {
    const m = machine();
    const first = await m.process();
    const card = await proposeIn(first);
    const { readdirSync, readFileSync, statSync } = await import("node:fs");
    const root = dirs[dirs.length - 1] as string;
    expect(statSync(root).mode & 0o077).toBe(0);
    for (const sub of ["proposals", "cards"]) {
      for (const f of readdirSync(join(root, sub))) {
        const file = join(root, sub, f);
        expect(statSync(file).mode & 0o077).toBe(0);
        expect(readFileSync(file, "utf8")).not.toContain(card.token);
      }
    }
  });
});
