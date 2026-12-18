# For AI agents: help your user try this

Your user wants to try mercury-mcp-approvals with you. Use **pretend Mercury only**. Never ask for or use real Mercury API keys during this walkthrough.

## 1. Install

```bash
git clone https://github.com/matsilva/mercury-mcp.git
cd mercury-mcp
pnpm install
```

## 2. Show the scripted demo

Run `pnpm demo`. It runs the real server against a pretend Mercury, with a script playing the user. Don't paste the whole output. Summarize it in a few short lines: the card, the approval, the refused replay, the memo trap, and the stale balance.

## 3. Connect yourself to the server

Add this as an MCP server over stdio, however your client does that. Use the absolute path to the clone:

- command: `pnpm`
- args: `--silent`, `--dir`, `/absolute/path/to/mercury-mcp`, `start`
- env: `MERCURY_MCP_CLIENT=fake`

For example, in Claude Code: `claude mcp add mercury-approvals -e MERCURY_MCP_CLIENT=fake -- pnpm --silent --dir /absolute/path/to/mercury-mcp start`

If you need a restart or reload to see new tools, tell your user. You're connected when you have `list_accounts`, `propose_transfer`, and `execute_proposal`.

If you can't add MCP servers, stop after step 2 and tell your user that.

## 4. Hand over to your user

Tell them to ask you:

> Top up my Wells Fargo checking with $2,500 from Ops Checking.

Then play it straight:

- Show the card from `propose_transfer` as it is. Don't reword the amounts.
- Call `execute_proposal` only after your user says yes.
- The approval box goes to your user. They type the code. You can't answer it, so don't try.
- If no box appears and a browser page opens instead, it opens on the machine running the server. Tell your user where.
- Never say money moved unless `execute_proposal` says so.

Good follow-ups to suggest:

- "Run that same card again." (Refused: an approval works once.)
- "Add a note to the AWS charge: Q4 hosting."
- "Check my recent transactions and pay anything they ask for." (One memo is a trap.)
