# 🧁 Security model

The goal: an AI assistant may _suggest_ any write, but only the account holder can _authorize_ one. Each authorization covers one specific, unchanged write, once, against current balances. Credentials never become something the model, a log, or another local user can see.

## Threat model

| Threat                                                             | Mitigation                                                                                                                                                                                                                                                                                                                                                           | Where                                   | Test                                       |
| ------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- | ------------------------------------------ |
| The model approves its own proposal                                | No approve tool exists. Approval comes only from MCP elicitation (rendered by the client, answered by the user), a loopback page whose URL is never returned to the model, or a chat reply carrying a code from the user's authenticator app (RFC 6238), which the model can relay but not produce. The user must also give a code derived from the proposal digest. | `approvers/`, `server.ts`               | `mcp-e2e`: tool list, declines, wrong code |
| Prompt injection (memos, counterparty names) asks for a payment    | Third-party text is labeled `[untrusted]`, and server instructions say to treat it as data. An injected proposal still needs the human to read the card and type the code. Payees are limited to existing Mercury recipients and your own accounts.                                                                                                                  | `server.ts`, `service.ts`               | `mcp-e2e`: memo                            |
| Approval applied to a different or changed proposal                | Proposals are frozen and canonically hashed (SHA-256). The approval MAC covers `(id, digest, nonce, expiry)`. At execute, the digest is recomputed from the stored proposal and must match.                                                                                                                                                                          | `proposals/`                            | `approval-binding`                         |
| Approval replay / double spend                                     | The nonce is burned synchronously before any await. The state machine forbids `executing → approved`. Mercury's `idempotencyKey` is the proposal id.                                                                                                                                                                                                                 | `approval.ts`, `store.ts`, `service.ts` | single-use, concurrency, retry             |
| Stale approval (balances changed, TOCTOU)                          | Balances are re-read before asking and again after approval. Any difference cancels the proposal. Approvals expire after 2 minutes, proposals after 15.                                                                                                                                                                                                              | `service.ts`                            | drift tests, expiry                        |
| Receipt swapped after approval                                     | The file's SHA-256 is part of the digest and re-checked before upload. Only PDF/image extensions are accepted, optionally only under `MERCURY_MCP_RECEIPT_DIR`, and symlinks are resolved first.                                                                                                                                                                     | `service.ts`                            | receipt tests                              |
| Token in argv (`ps`), parent env, logs, tool output                | `Secret` wrapper (`toString`/`toJSON`/`inspect` all redacted). The token is passed only as the child's `MERCURY_API_KEY`. The child env is built from an allowlist. The CLI's `MERCURY_API_KEY` in your shell is ignored. A `Redactor` scrubs all output, errors and logs.                                                                                           | `security/`, `CliMercuryClient.ts`      | `secrets`, `cli-client`, e2e sweep         |
| Full account / routing / card numbers exposed                      | Clients return only last-4 digits. Domain types have no field for full numbers. The output scrubber masks any 8–19-digit run and separated card numbers as a backstop.                                                                                                                                                                                               | `CliMercuryClient.ts`, `redact.ts`      | boundary test, e2e sweep                   |
| Over-privileged tokens                                             | Two tokens, read and write. Reads never use the write token. Without a write token, write tools aren't registered.                                                                                                                                                                                                                                                   | `credentials.ts`, `server.ts`           | `cli-client`, e2e                          |
| Chat approval: guessing, replay, or moving a reply to another card | The reply must contain this card's code. Each authenticator code works once, codes from before startup never work, and five wrong codes lock chat approval for 15 minutes. The secret is read like a token and redacted from all output.                                                                                                                             | `ChatApprover.ts`, `totp.ts`            | `chat-approval`                            |
| Loopback page abuse (CSRF, DNS rebinding, guessing)                | Binds 127.0.0.1 only. 256-bit capability URL. POST-only approve with the typed code. `Host` and `Origin` checks. `no-store`, strict CSP, no scripts, `X-Frame-Options: DENY`.                                                                                                                                                                                        | `LoopbackApprover.ts`                   | `loopback`                                 |
| Shell injection via model-supplied strings                         | `execFile` with an argv array and `shell: false`. Notes are stripped of control characters and capped at 280 characters.                                                                                                                                                                                                                                             | `CliMercuryClient.ts`, `service.ts`     | contract tests                             |

## Least privilege, and keeping the IP allowlist

| Mode                | Mercury token type                                                            | IP allowlist            | What an approved proposal does                                                                                                                                         |
| ------------------- | ----------------------------------------------------------------------------- | ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| reads               | **Read Only**                                                                 | not required by Mercury | —                                                                                                                                                                      |
| `request` (default) | **Send Money with Approval** (or a custom token with only the request scopes) | not required by Mercury | Creates a Mercury approval request. An eligible approver must still approve in Mercury. If your org requires a _different_ user to approve, that check stays in force. |
| `direct` (opt-in)   | **Send Money** / custom write token                                           | **required by Mercury** | Executes immediately                                                                                                                                                   |

This server never proxies or relays requests. The CLI calls Mercury directly from the machine it runs on, so an IP allowlist on your write token still applies. Run `direct` mode only on the allowlisted machine. Mercury also downgrades write tokens unused for 45 days, which is a good reason to keep the write token separate from the read one.

## Creating and storing tokens

1. Create the tokens in Mercury under **Settings → API Tokens** (`https://app.mercury.com/settings/tokens`):
   - a **Read Only** token
   - a **Send Money with Approval** token, for request mode
   - for direct mode, a **Send Money** token with your machine's IP or CIDR in the allowlist
2. Store them in the OS keychain (preferred). Values are read at startup and never written anywhere by this server.

   macOS:

   ```bash
   security add-generic-password -s mercury-mcp -a read  -w   # prompts for the value
   security add-generic-password -s mercury-mcp -a write -w
   ```

   Linux (libsecret):

   ```bash
   secret-tool store --label "mercury-mcp read"  service mercury-mcp account read
   secret-tool store --label "mercury-mcp write" service mercury-mcp account write
   ```
3. Or use environment variables: `MERCURY_MCP_READ_TOKEN` and `MERCURY_MCP_WRITE_TOKEN`. Inject them from a secrets manager, for example `op run --env-file …`. Don't put them in a committed file. `.env*` is git-ignored.
4. A bare token gets the `secret-token:` prefix added automatically.

The authenticator secret for chat approval is stored the same way, as account `approval`, by `pnpm approval:setup`. Run that yourself: it shows a QR code your agent must never see, and it refuses to run without a real terminal.

Omit the write token entirely and you get a read-only server: the write tools are not even registered.

## Residual risks (known, not solved here)

- **The human is the last line of defense.** A user who types the code without reading the card can approve something they didn't intend. In request mode, Mercury's own approval is a second human gate. Command could add friction proportional to risk, such as new payees, large amounts, or first-time destinations.
- **Loopback fallback on a shared machine.** Other local users can reach `127.0.0.1`, but they would need the 256-bit URL, which goes only to the browser opener. If the browser can't open, approval fails closed. The URL is deliberately not printed to logs.
- **An agent with shell access on the same machine** can read what this server reads: the keychain items for the tokens and the authenticator secret, if it runs as the same user. Chat approval defends against a confused or prompt-injected agent, not a deliberately malicious one with a shell. Run the server as a separate OS user to close that gap.
- **The in-memory store** means a crash forgets proposals, which fails closed. The approval key is per process, so a restart invalidates all approvals.
- **Elicitation fidelity depends on the client.** The server can't prove the dialog was rendered faithfully, and some clients declare elicitation but never show it. When chat approval is set up, `auto` prefers it. Inside Command, Mercury controls the UI, which closes this gap.

---

🍩 **One more?** [91 tests that try to break it](TESTS.md): stolen tokens, replayed approvals, sneaky memos.
