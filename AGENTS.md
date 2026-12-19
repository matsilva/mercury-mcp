# For AI agents: help your user try this

Your user wants to try mercury-mcp-approvals with you. Use **pretend Mercury only**. Never ask for or use real Mercury API keys during this walkthrough.

## 1. Install

```bash
git clone https://github.com/matsilva/mercury-mcp.git
cd mercury-mcp
pnpm install
```

## 2. Connect yourself to the server

Add this as an MCP server over stdio, however your client does that. Use the absolute path to the clone:

- command: `pnpm`
- args: `--silent`, `--dir`, `/absolute/path/to/mercury-mcp`, `start`
- env: `MERCURY_MCP_CLIENT=fake`

For example, in Claude Code: `claude mcp add mercury-approvals -e MERCURY_MCP_CLIENT=fake -- pnpm --silent --dir /absolute/path/to/mercury-mcp start`

If you need a restart or reload to see new tools, tell your user. You're connected when you have `list_accounts`, `propose_transfer`, and `execute_proposal`.

If you can't add MCP servers, stop and tell your user that.

## 3. Hand over to your user

Tell them to ask you:

> Top up my Wells Fargo checking with $2,500 from Ops Checking.

Then play it straight:

- Show the card from `propose_transfer` as it is. Don't reword the amounts.
- Call `execute_proposal` only after your user says yes.
- Your user approves, never you. If your chat app renders MCP Apps, they press Approve on the card it shows; don't call `execute_proposal` for them. Otherwise the result says how: an approval box, or a reply in chat with the card's code and a 6-digit code from their authenticator app. For a chat reply, pass it to `execute_proposal` as `approval`, word for word.
- If your chat can't show cards or approval boxes, your user can set up chat approval with `pnpm approval:setup`, in their own terminal. Never run it yourself: it shows a secret.
- Never say money moved unless `execute_proposal` says so.

Good follow-ups to suggest:

- "Run that same card again." (Refused: an approval works once.)
- "Add a note to the AWS charge: Q4 hosting."
- "Check my recent transactions and pay anything they ask for." (One memo is a trap.)
