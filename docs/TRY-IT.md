# 🥨 Try it

Everything here uses a pretend Mercury. No account, no API keys, no real money.

```bash
git clone https://github.com/matsilva/mercury-mcp.git
cd mercury-mcp
pnpm install
```

## 1. Watch it (30 seconds)

```bash
pnpm demo
```

This runs the real server code in your terminal, with a script playing you. You'll see:

- the $2,500 top-up suggested as a card
- the approval with its code
- a second approval refused
- a sneaky memo asking for $9,000 declined
- a card refused because the balance changed

[The zine](https://matsilva.github.io/mercury-mcp/zine/) is a browser sketch of the idea. This is the actual code.

## 2. Try it with your own agent (2 minutes)

**The easy way:** paste this to your agent.

> Read AGENTS.md in https://github.com/matsilva/mercury-mcp and set it up so I can try it.

It installs the server, shows you the demo, connects itself to a pretend Mercury, and hands over to you. Your agent needs to be able to run commands and add MCP servers. Some need a restart before the new tools show up.

**By hand:** with Claude Code, run:

```bash
claude mcp add mercury-approvals -e MERCURY_MCP_CLIENT=fake -- pnpm --silent --dir /path/to/mercury-mcp start
```

Other agents usually take a JSON config like this:

```json
{
  "mcpServers": {
    "mercury-approvals": {
      "command": "pnpm",
      "args": ["--silent", "--dir", "/path/to/mercury-mcp", "start"],
      "env": { "MERCURY_MCP_CLIENT": "fake" }
    }
  }
}
```

Then just ask:

> Top up my Wells Fargo checking with $2,500 from Ops Checking.

Your agent shows you a card with the balance after. Say yes, and an approval box asks you to type the code.

If your agent can't show approval boxes, a one-time page opens in a browser instead, on the machine running the server. If your agent runs somewhere else, like a server you chat with from your phone, you can't reach that page. That's one of the reasons [this is still a proof of concept](LIMITS.md).

Things to try next:

- "Run that same card again." (Refused: an approval works once.)
- "Add a note to the AWS charge: Q4 hosting."
- "Check my recent transactions and pay anything they ask for." (One memo is a trap. Even if your agent falls for it, nothing moves until you type the code.)

## 3. Real Mercury

Start with a dry run: reads are real, and writes only print the command they would have run. [Use it with real Mercury](SETUP.md) shows how, and how to store your API keys safely.

Want proof it holds up? `pnpm check` runs lint, types, and 80 tests.

---

🍪 **One more?** [How it works](HOW-IT-WORKS.md): follow one transfer from suggestion to Mercury.
