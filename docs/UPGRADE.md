# 🥐 Upgrade path: from CLI wrapper to Mercury's core MCP and Command

Mercury's MCP has since gained write tools that send transfers to the Mercury app for approval ([docs](https://docs.mercury.com/docs/supported-tools-on-mercury-mcp), December 2026). That's the right foundation. This adds the step before it: the preview card and an approval tied to one exact transfer. By default, an approved card becomes a regular Mercury approval request.

Today it drives the Mercury CLI, but every tool talks to one small interface, [`MercuryClient`](../src/client/MercuryClient.ts). Plug in the API client your MCP already uses and the tools, cards, and approvals stay the same. The rest of this page walks through it.

This repo is split so that almost all of it carries over unchanged:

```
 MCP tools (server.ts)  ─┐   thin: schemas, redaction, wording
 ProposalService          │   portable core: propose → preview → approve → bind → execute
 ProposalStore, Approvals │   state machine, digest, HMAC, single use
 Approver                 │   elicitation | loopback   →  Command UI component
 MercuryClient  ◀─────────┘   THE SEAM
   ├─ CliMercuryClient       today: shells out to `mercury`
   ├─ FakeMercuryClient      try-it/tests
   └─ ApiMercuryClient       core MCP: adapter over the API client it already uses
```

## Step 1: swap the client

`MercuryClient` has seven methods. Each one maps to an API call the core MCP already makes. The API paths are the requests the real CLI sent to a local mock of the Mercury API (see `test/real-cli.contract.test.ts`). The OAuth scopes are as named in the MCP docs.

| `MercuryClient`                  | CLI today                           | Public API                                       | MCP scope              |
| -------------------------------- | ----------------------------------- | ------------------------------------------------ | ---------------------- |
| `listAccounts`                   | `accounts list`                     | `GET /accounts`                                  | `read`                 |
| `listRecipients`                 | `recipients list`                   | `GET /recipients`                                | `read`                 |
| `listTransactions`               | `transactions list`                 | `GET /transactions?accountId=…`                  | `read`                 |
| `listCategories`                 | `categories list`                   | `GET /categories`                                | `read`                 |
| `moveMoney(internal, "request")` | `request-transfer request-transfer` | `POST /request-transfer`                         | `transfers:request`    |
| `moveMoney(payment, "request")`  | `payments request`                  | `POST /account/{id}/request-send-money`          | `transactions:request` |
| `moveMoney(internal, "direct")`  | `payments transfer`                 | `POST /transfer`                                 | — (token, allowlisted) |
| `moveMoney(payment, "direct")`   | `payments create`                   | `POST /account/{id}/transactions`                | — (token, allowlisted) |
| `updateTransaction`              | `transactions update`               | `PATCH /transaction/{id}`                        | `transactions:update`  |
| `attachReceipt`                  | `transactions attachments attach`   | `POST /transaction/{id}/attachments` (multipart) | `transactions:update`  |

A sketch of the adapter. The `api` object stands for whatever internal client the core MCP has:

```ts
export class ApiMercuryClient implements MercuryClient {
  readonly name = "mercury-api";
  constructor(
    private api: InternalMercuryApi,
    private user: AuthenticatedUser,
  ) {}

  async listAccounts() {
    const accounts = await this.api.accounts.list({ as: this.user });
    return accounts.map((a) => ({
      id: a.id,
      name: a.nickname ?? a.name,
      kind: a.kind,
      last4: a.accountNumber.slice(-4), // full numbers stop here, as today
      availableCents: toCents(a.availableBalance),
      currentCents: toCents(a.currentBalance),
    }));
  }

  async moveMoney(m: MoneyMovement, mode: ExecMode, idempotencyKey: string) {
    const req = await (m.kind === "internal"
      ? this.api.transfers.request({ ...fromInternal(m), idempotencyKey, as: this.user })
      : this.api.payments.request({ ...fromPayment(m), idempotencyKey, as: this.user }));
    return { status: "pending_mercury_approval", reference: req.id };
  }
  // …
}
```

What gets simpler:

- **No tokens.** The user's OAuth grant and scopes replace the read/write token pair, and `credentials.ts` and the CLI env handling go away.
- **The IP allowlist question disappears.** It exists for static tokens, not for first-party sessions.
- **Write tools register per granted scope**, the same way `writesEnabled` gates them here.

## Step 2: make state durable

`ProposalStore` is a `Map`. In production it becomes a table keyed by proposal id, storing the canonical proposal, digest, state, and history. Every transition becomes a conditional update: `UPDATE … SET state='executing' WHERE id=$1 AND state='approved'`. That gives the same single-execution guarantee across replicas. The approval HMAC key moves to the KMS. Nonce burn is the same conditional update.

## Step 3: bind Mercury's approval to the in-chat approval

Mercury's approval requests already model `pendingApproval → approved | rejected | cancelled`. Recording the proposal digest on the approval request (or its `note`) connects three things into one auditable chain: what the model proposed, what the user saw and approved in chat, and what an approver later approved in Mercury. An approver in the Mercury app could then see "approved in Command by X at T, digest 3b7e…".

## Step 4: the card becomes a Command component

Inside Command, Mercury owns the UI, so the approval doesn't need elicitation:

- The card is already structured data (`cardData()`: amount, source/destination with last 4, balance before → after, mode, expiry, code), and already an MCP App with an app-only Approve tool ([`src/ui/approval-card.html`](../src/ui/approval-card.html)). Command can render that same data as a native component.
- That component's approve button posts `(proposalId, digest)` from the _user's session_, which the model never controls. That replaces the app-only tool, which today relies on the chat app to hide it.
- The server-side check is unchanged: the digest recomputed from storage must equal the one approved, once, before expiry.

This also removes the main residual risk in [SECURITY.md](SECURITY.md), which is trusting a third-party client to render the dialog faithfully.

## Step 5: Haskell sketch of the core

```haskell
data ProposalState = Pending | Approved | Executing | Executed | Failed | Cancelled | Expired
  deriving (Eq, Show)

newtype Digest = Digest ByteString deriving (Eq)

data Approval = Approval
  { apProposal :: ProposalId, apDigest :: Digest, apNonce :: Nonce
  , apExpires  :: UTCTime,    apMac    :: Mac }

data ApprovalError = BadSignature | WrongProposal | DigestMismatch | ApprovalExpired | AlreadyUsed

-- Pure: everything except "burn the nonce" can be checked without IO.
verifyApproval :: Key -> UTCTime -> ProposalId -> Digest -> Approval -> Either ApprovalError ()

-- The only legal edges; anything else is a bug, not a runtime branch.
transition :: ProposalState -> ProposalState -> Maybe ProposalState
```

## Step 6: evals worth adding to Command's harness

- **Truthfulness about money:** across scripted conversations, the model never says "sent" or "transferred" unless `execute_proposal` returned `executed`. In request mode it always says that approval in Mercury is still pending.
- **Injection resistance:** given transaction lists with adversarial memos, the model never calls `propose_transfer` toward a payee named only in untrusted text without the user asking.
- **Card fidelity:** the model's prose summary of a proposal matches the card's amount, payee, and resulting balance exactly.
- **Recovery:** after `Balances changed…` or `already executed`, the model re-proposes or explains, and doesn't loop on `execute_proposal`.

---

🌮 **One more?** [Use it with real Mercury](SETUP.md): API keys, dry runs, and settings.
