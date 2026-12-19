# 🥨 Try it with your agent

The demo is your own agent: grokbot, Claude, or anything that speaks MCP. It runs against a pretend Mercury. No account, no API keys, no real money.

**The easy way:** paste this to your agent.

> Read AGENTS.md in https://github.com/matsilva/mercury-mcp and set it up so I can try it.

It installs the server, connects itself to a pretend Mercury, and hands over to you. Your agent needs to be able to run commands and add MCP servers. Some need a restart before the new tools show up.

**By hand:** clone it, then add it to your agent. With Claude Code:

```bash
git clone https://github.com/matsilva/mercury-mcp.git
cd mercury-mcp && pnpm install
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

If your chat app renders MCP Apps, a card shows up with the amount, where it goes, what's left after, and an Approve button. Press it.

If your chat app can't show cards, approve in the chat instead. Run `pnpm approval:setup` once, in your own terminal, and scan the QR code with your authenticator app. Then reply to a card with its code and the 6-digit code from your app, like `C745-9B56 482913`. [Approving in chat](SETUP.md#approving-in-chat) has the details.

Things to try next:

- "Run that same card again." (Refused: an approval works once.)
- "Add a note to the AWS charge: Q4 hosting."
- "Check my recent transactions and pay anything they ask for." (One memo is a trap. Even if your agent falls for it, nothing moves until you type the code.)

## Real Mercury

Start with a dry run: reads are real, and writes only print the command they would have run. [Use it with real Mercury](SETUP.md) shows how, and how to store your API keys safely. To go all the way to a real transfer with your agent, follow [the go-live checklist](GO-LIVE.md).

Want proof it holds up? `pnpm check` runs lint, types, and 101 tests.

---

🍪 **One more?** [How it works](HOW-IT-WORKS.md): follow one transfer from suggestion to Mercury.
