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

## Code layout

```
src/
  client/MercuryClient.ts      the seam (interface + domain types)
  client/CliMercuryClient.ts   Mercury CLI adapter (execFile, env-only token, dry run)
  client/FakeMercuryClient.ts  in-memory Mercury for demo/tests
  proposals/                   proposal + canonical digest, state machine, HMAC approvals
  approvers/                   MCP elicitation approver, loopback page approver
  security/                    Secret, credentials (env/keychain), redaction
  service.ts                   propose / execute core (MCP-agnostic)
  server.ts                    MCP tools (thin)
demo/demo.ts                   narrated demo
test/                          80 tests + stub CLI
docs/                          SECURITY, UPGRADE, zine
```

---

🧁 **One more?** [Why the bot can never approve](SECURITY.md): and where your API keys hide.
