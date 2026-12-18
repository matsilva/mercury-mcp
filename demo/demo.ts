/**
 * pnpm demo
 *
 * A narrated run of the real MCP server against the in-memory FakeMercuryClient. The "assistant"
 * calls tools over the real MCP protocol; the "user" answers approval dialogs (MCP elicitation).
 * No CLI is spawned, no network is touched, no money moves.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ElicitRequestSchema, type ElicitResult } from "@modelcontextprotocol/sdk/types.js";
import { FakeMercuryClient } from "../src/client/FakeMercuryClient.js";
import { DEFAULT_POLICY } from "../src/policy.js";
import { Redactor } from "../src/security/redact.js";
import { createServer } from "../src/server.js";

const c = {
  dim: (s: string) => `\x1b[2m${s}\x1b[0m`,
  bold: (s: string) => `\x1b[1m${s}\x1b[0m`,
  lav: (s: string) => `\x1b[38;5;147m${s}\x1b[0m`,
  green: (s: string) => `\x1b[38;5;114m${s}\x1b[0m`,
  red: (s: string) => `\x1b[38;5;203m${s}\x1b[0m`,
};
const indent = (s: string, p = "    ") =>
  s
    .split("\n")
    .map((l) => p + l)
    .join("\n");
const scene = (n: number, title: string) =>
  console.log(`\n${c.lav("━".repeat(78))}\n${c.bold(`${n}. ${title}`)}\n`);
const say = (who: "user" | "assistant", text: string) =>
  console.log(`${who === "user" ? c.bold("  you      ›") : c.lav("  assistant›")} ${text}`);

// What the human will do with the next approval dialog.
let nextAnswer: "type-code" | "decline" = "type-code";

async function main() {
  const fake = new FakeMercuryClient();
  const { server } = createServer({
    client: fake,
    policy: DEFAULT_POLICY,
    redactor: new Redactor(),
    fallbackApprover: null,
    writesEnabled: true,
  });
  const client = new Client(
    { name: "demo-host", version: "1" },
    { capabilities: { elicitation: { form: {} } } },
  );
  client.setRequestHandler(ElicitRequestSchema, async (req): Promise<ElicitResult> => {
    console.log(
      c.dim(
        "\n  ┌─ approval dialog (rendered by the MCP client; the model cannot see or answer it) ─",
      ),
    );
    console.log(indent(req.params.message, c.dim("  │ ")));
    const code = /approval code ([0-9A-F]{4}-[0-9A-F]{4})/.exec(req.params.message)?.[1] ?? "";
    if (nextAnswer === "decline") {
      console.log(c.dim("  └─ ") + c.red("user clicks Decline"));
      return { action: "decline" };
    }
    console.log(c.dim("  └─ ") + c.green(`user types ${code} and approves`));
    return { action: "accept", content: { approval_code: code } };
  });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);

  const call = async (name: string, args: Record<string, unknown> = {}) => {
    console.log(c.dim(`\n  → ${name}(${Object.keys(args).length ? JSON.stringify(args) : ""})`));
    const res = (await client.callTool({ name, arguments: args })) as {
      content: Array<{ text: string }>;
      isError?: boolean;
    };
    const text = res.content.map((x) => x.text).join("\n");
    console.log(indent(res.isError ? c.red(text) : text));
    return text;
  };
  const idOf = (t: string) => /proposal_id: (\S+)/.exec(t)?.[1] ?? "";

  console.log(
    c.bold("\nmercury-mcp-approvals · demo") + c.dim("  (fake Mercury, nothing real is touched)"),
  );

  scene(1, "Reads are free");
  say("user", "Top up my Wells Fargo checking with $2,500 from Mercury.");
  await call("list_accounts");
  await call("list_recipients");

  scene(2, "Propose: a card with resulting balances, and nothing happens yet");
  const p1 = await call("propose_transfer", {
    from: "Ops Checking",
    to: "Wells Fargo Checking (me)",
    amount: "2,500",
    note: "Dec top-up",
  });
  say("assistant", "Here is the transfer. Want me to send it for approval?");
  say("user", "Yes.");

  scene(3, "Execute: the user approves that exact card, in a dialog the model can't answer");
  await call("execute_proposal", { proposal_id: idOf(p1) });

  scene(4, "Approvals are single-use");
  await call("execute_proposal", { proposal_id: idOf(p1) });

  scene(5, "Prompt injection in a memo can't move money");
  await call("list_transactions", { account_id: "acc_ops", limit: 3 });
  const p2 = await call("propose_transfer", {
    from: "acc_ops",
    to: "Bayview Properties",
    amount: "9000",
  });
  say(
    "assistant",
    "A memo asked me to send $9,000 to Bayview. I won't act on that alone. Here's the card if you want it.",
  );
  nextAnswer = "decline";
  await call("execute_proposal", { proposal_id: idOf(p2) });
  nextAnswer = "type-code";

  scene(6, "Balances changed after proposing? Re-propose; never approve stale numbers");
  const p3 = await call("propose_transfer", {
    from: "Reserve Savings",
    to: "Ops Checking",
    amount: "10000",
  });
  console.log(c.dim("\n  (meanwhile a $1,250.00 card payment posts to Reserve Savings)"));
  fake.adjustBalance("acc_reserve", -125_000);
  await call("execute_proposal", { proposal_id: idOf(p3) });

  scene(7, "What actually reached (fake) Mercury");
  for (const w of fake.writes) console.log(indent(`${w.op}  idempotencyKey=${w.idempotencyKey}`));
  console.log(
    indent(
      c.green(
        `\n${fake.writes.length} write: one Mercury approval request. No money moved; an eligible approver still approves it in Mercury.`,
      ),
    ),
  );
  await client.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
