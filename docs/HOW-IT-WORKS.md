# 🍪 How it works

One transfer, from proposal to Mercury approval request:

```mermaid
sequenceDiagram
  participant M as Model
  participant S as mercury-mcp-approvals
  participant U as User (client UI)
  participant C as MercuryClient (CLI today)
  M->>S: propose_transfer(from, to, amount)
  S->>C: listAccounts / listRecipients
  S-->>M: card + proposal_id (digest d, code 2533-BFEF)
  M->>S: execute_proposal(proposal_id)
  S->>C: re-read balances (drift check)
  S->>U: elicitation: card + "type 2533-BFEF"
  U-->>S: accept, "2533-BFEF"
  S->>S: grant HMAC(id, d, nonce, exp) → consume (burn nonce)
  S->>C: re-read balances (TOCTOU check)
  S->>C: moveMoney(…, idempotencyKey = proposal_id)
  S-->>M: pending_mercury_approval (no money moved yet)
```

Approving in chat swaps the two `U` lines. The model shows the card, the user replies `2533-BFEF 482913`, and the model calls `execute_proposal(proposal_id, approval)` with that reply. The server checks the card code and the authenticator code, then continues the same way.

## Code layout

```
src/
  client/MercuryClient.ts      the seam (interface + domain types)
  client/CliMercuryClient.ts   Mercury CLI adapter (execFile, env-only token, dry run)
  client/FakeMercuryClient.ts  in-memory Mercury for trying it and tests
  proposals/                   proposal + canonical digest, state machine, HMAC approvals
  approvers/                   approval card (MCP Apps), approval box (MCP elicitation), chat + authenticator code, browser page
  ui/approval-card.html        the card: amount, to, from, what's left, Approve
  state/StateDir.ts            approval state shared by every server process (files, locks)
  security/                    Secret, credentials (env/keychain), redaction, authenticator codes
  service.ts                   propose / execute core (MCP-agnostic)
  server.ts                    MCP tools (thin)
  setup-approval.ts            pnpm approval:setup: connect an authenticator app
test/                          107 tests + stub CLI
docs/                          SECURITY, UPGRADE, zine
```

---

🧁 **One more?** [Why the bot can never approve](SECURITY.md): and where your API keys hide.
