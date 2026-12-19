# 🍩 What the tests prove

`pnpm test` runs 107 tests with no network, no real CLI, and no money. A per-worker guard puts [`test/bin/mercury`](../test/bin/mercury), a stub that records argv and env, first on `PATH`, and the run refuses to start otherwise.

- **Binding** ([approval-binding.test.ts](../test/approval-binding.test.ts)):
  - A proposal edited after approval, or before execute, is refused.
  - An approval can't be used on another proposal, replayed, edited, forged with another key, or used after expiry.
  - Concurrent executes produce one write.
- **Flow** ([proposal-flow.test.ts](../test/proposal-flow.test.ts)):
  - The card content is complete.
  - Decline or a wrong code executes nothing.
  - With no approval channel, writes fail closed.
  - Money always needs a human, even with metadata approval off.
  - Balance drift is caught before and during approval.
  - Expiry and cancellation hold, and retries reuse the idempotency key.
  - Receipt fingerprinting and path rules hold.
- **Secrets** ([secrets.test.ts](../test/secrets.test.ts), [cli-client.test.ts](../test/cli-client.test.ts)):
  - A token never appears in argv, never comes from the parent environment, and never shows in `String`, JSON, or `inspect`.
  - Reads use the read token and writes the write token.
  - A CLI that prints the token and an account number on stderr leaks neither.
  - Full numbers stop at the client boundary.
- **MCP surface** ([mcp-e2e.test.ts](../test/mcp-e2e.test.ts)):
  - No approve tool exists, and `execute_proposal` takes only the id and, for chat approval, the user's reply.
  - Only read tools exist without a write token.
  - The top-up works end to end over the real SDK.
  - A sweep of every tool's output, with a leaky fake client and a leaky error, finds no token and no unmasked number.
- **Approval card** ([approval-card.test.ts](../test/approval-card.test.ts)):
  - Propose tools point at the card, the Approve tool is app-only, and chat apps that don't render cards never see it.
  - The card's token is in `_meta` only, never in text the model reads.
  - The model calling `execute_proposal` only gets "waiting for the user".
  - Approve runs that proposal once. A wrong token, or one card's token on another card, does nothing.
  - With an authenticator, the card needs the code too, and a mistyped code can be retried.
- **Shared state** ([shared-state.test.ts](../test/shared-state.test.ts)), for chat apps that start a new server process for the card:
  - A card press handled by a new process approves what the first one proposed, and the first sees it done.
  - Cancel in one process holds in all. Four processes pressing the same card produce one write.
  - A fresh process accepts the code showing now, a used code can't be replayed in another process, and the wrong-code lockout counts across processes.
  - State files are owner-only and hold no token.
- **Approving in chat** ([chat-approval.test.ts](../test/chat-approval.test.ts)):
  - The authenticator code matches the RFC 6238 test vectors.
  - Without a reply, or with a reply the model could write itself ("yes", the card code alone, a made-up 6-digit code), nothing runs.
  - A reply for one card can't approve another, a used code can't be replayed, and a code from before startup never works.
  - Five wrong codes lock chat approval.
  - With chat set up, a client that claims to show approval boxes but never does isn't relied on.
- **Real Mercury CLI** ([real-cli.contract.test.ts](../test/real-cli.contract.test.ts), opt-in with `pnpm test:cli-contract`):
  - Runs the real `mercury` binary against a pretend Mercury API on 127.0.0.1 and checks each HTTP request: method, path, body, idempotency key, and which key it used.
  - Passes on CLI 0.17.0. On 0.11.8 it fails and says to upgrade.
- **Loopback page** ([loopback.test.ts](../test/loopback.test.ts)):
  - The URL never appears in tool output.
  - Approving requires POST plus the typed code.
  - Cross-origin, DNS-rebinding (`Host`), and guessed-token requests are rejected.

I also mutation-checked the suite: removing any one of 20 protections makes at least one test fail. The one exception is the explicit double-execute guard, which the state machine's transition table also enforces.

---

🥐 **One more?** [For the Mercury team](UPGRADE.md): how this plugs into your MCP.
