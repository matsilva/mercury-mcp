# mercury-mcp-approvals

**Propose → preview → human approves that exact proposal → execute once.**
An MCP server that gives an AI assistant approval-gated _writes_ to Mercury: transfers, payments, transaction notes and categories, and receipts. It drives the official [Mercury CLI](https://github.com/MercuryTechnologies/mercury-cli) through a single swappable client interface, so Mercury's core MCP could adopt the same tools on top of its own API client.

> A proof of concept by a Mercury customer. It is unofficial and not affiliated with or endorsed by Mercury. The demo and tests never touch a real account.

<a href="https://matsilva.github.io/mercury-mcp/zine/"><img src="docs/zine/zine.png" width="900" alt="One-page zine: The Wells Fargo top-up. The assistant proposes a $2,500 payment card with the balance after, you type the approval code, and the approval works once for that exact transfer."></a>

<sub>A one-page zine. [Open the interactive version](https://matsilva.github.io/mercury-mcp/zine/) to approve the card, then try to break it. Source: [docs/zine/index.html](docs/zine/index.html).</sub>

---

## The problem I ran into

I bank with Mercury and also have a checking account at Wells Fargo. When I wanted to top it up from Mercury, my AI assistant could read every balance through the Mercury MCP I had connected, but it couldn't do anything. That MCP was read-only for me. It couldn't stage a transfer, categorize a transaction, add a note, or attach a receipt.

So I did it by hand: the Mercury CLI, a write-scoped API token, and Mercury's required IP allowlist, which meant running it from the one MacBook the token was allowlisted to. No step said "here's what will happen, and here's your balance afterwards". There was just a `Proceed? [Y/n]` in a terminal. My assistant had no safe way to _propose_ the transfer and let me _approve_ it.

## What Mercury has shipped since

Mercury's MCP docs ([supported tools](https://docs.mercury.com/docs/supported-tools-on-mercury-mcp), updated December 2026) now list write tools:

- `requestSendMoney` and `requestTransferMoney`
- `updateTransaction` for notes and categories
- receipt and attachment tools

Money still moves only after an eligible person approves the request in the Mercury app. I think that's the right foundation, and this project builds on it rather than around it. In its default mode, an approved proposal here becomes exactly that kind of Mercury approval request.

## What this adds: the last mile, inside the conversation

|                                   |                                                                                                                                                                                                                                                                                                                                                                                                     |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A preview before the yes**      | Every write starts as a proposal card: amount, masked source and destination, method, and **each account's balance before → after**. Nothing happens at Mercury yet.                                                                                                                                                                                                                                |
| **Approval the model can't give** | `execute_proposal` asks the _user_ through [MCP elicitation](https://modelcontextprotocol.io/specification/draft/client/elicitation), a dialog the client renders and only the human can answer. They type a short code derived from the proposal's hash. No tool approves. Clients without elicitation get a one-time `127.0.0.1` page opened in the browser, and its URL never reaches the model. |
| **Bound to the exact proposal**   | Proposals are immutable and canonically hashed (SHA-256). The approval is an HMAC over `(proposal id, digest, nonce, expiry)`. Changing a cent, the payee, the mode, or the expiry gives a different digest, and execution is refused.                                                                                                                                                              |
| **Single-use, short-lived**       | The approval's nonce is burned synchronously before execution, so two concurrent `execute` calls produce one write. Approvals expire in 2 minutes and proposals in 15.                                                                                                                                                                                                                              |
| **Fresh numbers**                 | Balances are re-read before the user is asked and again after they approve. If anything moved, the proposal is cancelled and the user approves current numbers.                                                                                                                                                                                                                                     |
| **Idempotent retries**            | The proposal id is the Mercury `idempotencyKey`. A failed execution can be retried, but only with a fresh approval, and Mercury dedupes it.                                                                                                                                                                                                                                                         |
| **Secrets and numbers stay put**  | Tokens come only from env vars or the OS keychain and reach the CLI only through the child's environment, never argv. They are never logged or returned. Account, routing, and card numbers are cut to the last 4 digits at the client boundary and scrubbed again on the way out.                                                                                                                  |

## Try it (no Mercury account needed)

```bash
pnpm install
pnpm demo     # narrated run over real MCP, against an in-memory fake Mercury
pnpm check    # biome + tsc + 80 tests
```

`pnpm demo` plays the whole story:

- The Wells Fargo top-up as a card with resulting balances.
- An approval dialog where the user types `3B7E-5E86`. The code varies per run.
- A Mercury approval request is created, and a replay is refused.
- A prompt-injection memo asking for $9,000 gets declined.
- A stale-balance proposal is cancelled.
- Finally, a ledger showing that exactly one request reached (fake) Mercury.

### Use it from an MCP client

```bash
# Fake Mercury: safe to play with
claude mcp add mercury-approvals -e MERCURY_MCP_CLIENT=fake -- npx tsx /abs/path/to/src/index.ts

# Real Mercury, dry run: reads are real; writes log the exact CLI command and send nothing
claude mcp add mercury-approvals -e MERCURY_MCP_DRY_RUN=1 -- npx tsx /abs/path/to/src/index.ts

# Real Mercury, request mode (default): writes become Mercury approval requests
claude mcp add mercury-approvals -- npx tsx /abs/path/to/src/index.ts
```

Real mode needs the [Mercury CLI](https://github.com/MercuryTechnologies/mercury-cli) on `PATH` and tokens in your keychain or environment. See [docs/SECURITY.md → Creating and storing tokens](docs/SECURITY.md#creating-and-storing-tokens).

| Env var                         | Default               |                                                                                                          |
| ------------------------------- | --------------------- | -------------------------------------------------------------------------------------------------------- |
| `MERCURY_MCP_CLIENT`            | `cli`                 | `fake` = in-memory Mercury                                                                               |
| `MERCURY_MCP_EXEC`              | `request`             | `request` = Mercury approval request (no IP allowlist needed). `direct` = execute (IP-allowlisted token) |
| `MERCURY_MCP_DRY_RUN`           | off                   | `1` = never spawn write commands                                                                         |
| `MERCURY_MCP_ENVIRONMENT`       | `production`          | `sandbox` passes `--environment sandbox` to the CLI                                                      |
| `MERCURY_MCP_MAX_TRANSFER`      | `25000`               | per-proposal ceiling, dollars                                                                            |
| `MERCURY_MCP_PAYMENT_METHODS`   | `ach,realTimePayment` | allowed methods                                                                                          |
| `MERCURY_MCP_METADATA_APPROVAL` | on                    | `off` lets note, category, and receipt edits skip the dialog. Money movement **always** asks             |
| `MERCURY_MCP_RECEIPT_DIR`       | unset                 | receipts must live under this directory                                                                  |
| `MERCURY_MCP_LOOPBACK_APPROVER` | on                    | `0` = fail closed on clients without elicitation                                                         |

## Tools

| Tool                                                    | Effect                                                                                                     |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `list_accounts`, `list_recipients`, `list_transactions` | Read only, masked. Third-party memo text is labeled `[untrusted]`.                                         |
| `propose_transfer`                                      | Card for moving money to your own account or an **existing** recipient (no recipient creation, by design). |
| `propose_transaction_update`                            | Card for a note and/or category change.                                                                    |
| `propose_receipt_attachment`                            | Card for attaching a PDF or image. The file is fingerprinted, and a changed file is refused.               |
| `execute_proposal`                                      | Takes **only** `proposal_id`. Asks the human, then executes that proposal once.                            |
| `get_proposal`, `cancel_proposal`                       | Inspect, or kill for good.                                                                                 |

```mermaid
sequenceDiagram
  participant M as Model
  participant S as mercury-mcp-approvals
  participant U as User (client UI)
  participant C as MercuryClient (CLI today)
  M->>S: propose_transfer(from, to, amount)
  S->>C: listAccounts / listRecipients
  S-->>M: card + proposal_id (digest d, code 3B7E-5E86)
  M->>S: execute_proposal(proposal_id)
  S->>C: re-read balances (drift check)
  S->>U: elicitation: card + "type 3B7E-5E86"
  U-->>S: accept, "3B7E-5E86"
  S->>S: grant HMAC(id, d, nonce, exp) → consume (burn nonce)
  S->>C: re-read balances (TOCTOU check)
  S->>C: moveMoney(…, idempotencyKey = proposal_id)
  S-->>M: pending_mercury_approval (no money moved yet)
```

## What the tests prove

`pnpm test` runs 80 tests with no network, no real CLI, and no money. A per-worker guard puts [`test/bin/mercury`](test/bin/mercury), a stub that records argv and env, first on `PATH`, and the run refuses to start otherwise.

- **Binding** ([approval-binding.test.ts](test/approval-binding.test.ts)):
  - A proposal edited after approval, or before execute, is refused.
  - An approval can't be used on another proposal, replayed, edited, forged with another key, or used after expiry.
  - Concurrent executes produce one write.
- **Flow** ([proposal-flow.test.ts](test/proposal-flow.test.ts)):
  - The card content is complete.
  - Decline or a wrong code executes nothing.
  - With no approval channel, writes fail closed.
  - Money always needs a human, even with metadata approval off.
  - Balance drift is caught before and during approval.
  - Expiry and cancellation hold, and retries reuse the idempotency key.
  - Receipt fingerprinting and path rules hold.
- **Secrets** ([secrets.test.ts](test/secrets.test.ts), [cli-client.test.ts](test/cli-client.test.ts)):
  - A token never appears in argv, never comes from the parent environment, and never shows in `String`, JSON, or `inspect`.
  - Reads use the read token and writes the write token.
  - A CLI that prints the token and an account number on stderr leaks neither.
  - Full numbers stop at the client boundary.
- **MCP surface** ([mcp-e2e.test.ts](test/mcp-e2e.test.ts)):
  - No approve tool exists, and `execute_proposal` takes only the id.
  - Only read tools exist without a write token.
  - The top-up works end to end over the real SDK.
  - A sweep of every tool's output, with a leaky fake client and a leaky error, finds no token and no unmasked number.
- **Loopback page** ([loopback.test.ts](test/loopback.test.ts)):
  - The URL never appears in tool output.
  - Approving requires POST plus the typed code.
  - Cross-origin, DNS-rebinding (`Host`), and guessed-token requests are rejected.

I also mutation-checked the suite: removing any one of 20 protections makes at least one test fail. The one exception is the explicit double-execute guard, which the state machine's transition table also enforces.

## Folding this into Mercury's core MCP

Every tool depends only on [`MercuryClient`](src/client/MercuryClient.ts), a small interface that returns domain objects with cents and last-4 digits only. Swapping `CliMercuryClient` for an adapter over the API client the core MCP already uses changes no tool, card, or approval code. [docs/UPGRADE.md](docs/UPGRADE.md) maps each method to the API endpoint and OAuth scope, and covers the rest of the path:

- a durable proposal store
- attaching the digest to Mercury's approval requests
- the card as a Command UI component
- a Haskell sketch of the state machine
- eval ideas

## Security

See **[docs/SECURITY.md](docs/SECURITY.md)** for the threat model, token setup, and the residual risks I know of.

## Layout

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

## Honest limits

- **Never run against a live Mercury account.** Command shapes and flags come from reading the CLI's source:
  - `payments transfer`, `request-transfer request-transfer`, `payments create|request`, `transactions update`, `transactions:attachments attach`
  - amounts in dollars, `MERCURY_API_KEY`, `--format`
- **Two CLI details are unverified.** First, whether non-interactive money commands accept `--yes`; it's configurable through `MERCURY_MCP_CLI_CONFIRM_FLAG`. Second, the exact JSON shape of list output; the parser accepts arrays, wrapped arrays, and JSON Lines.
- **State lives in memory, in one process.** A restart forgets proposals, which fails closed. Production needs a durable store (see UPGRADE).
- **Elicitation support differs across MCP clients.** Without it, the loopback page is the fallback.

MIT licensed.
