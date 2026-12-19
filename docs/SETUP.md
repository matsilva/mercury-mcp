# 🌮 Setup

Add the server to an MCP client such as Claude Code:

```bash
# Fake Mercury: safe to play with
claude mcp add mercury-approvals -e MERCURY_MCP_CLIENT=fake -- pnpm --silent --dir /path/to/mercury-mcp start

# Real Mercury, dry run: reads are real; writes log the exact CLI command and send nothing
claude mcp add mercury-approvals -e MERCURY_MCP_DRY_RUN=1 -- pnpm --silent --dir /path/to/mercury-mcp start

# Real Mercury, request mode (default): writes become Mercury approval requests
claude mcp add mercury-approvals -- pnpm --silent --dir /path/to/mercury-mcp start
```

Real mode needs the [Mercury CLI](https://github.com/MercuryTechnologies/mercury-cli) 0.14.0 or later on `PATH` (`mercury upgrade`), and tokens in your keychain or environment. See [Creating and storing tokens](SECURITY.md#creating-and-storing-tokens).

## Approving on a card

If your chat app renders [MCP Apps](https://apps.extensions.modelcontextprotocol.io/api/documents/Overview.html), each proposal shows up as a small card: the amount, who it goes to, what's left after, and an Approve button. Your agent can't press it. The button calls `approve_from_card`, which the chat app hides from the agent, and which the server only lists for chat apps that render cards.

If you've set up an authenticator (next section), the card also asks for its 6-digit code. That's the one check the server does itself, so set it up if your agent has a shell on the same machine.

Some chat apps start a new server process for the card's button. So proposals, card tokens and used authenticator codes live in a small folder every server process on the machine shares: `~/Library/Application Support/mercury-mcp` on macOS, `~/.local/state/mercury-mcp` elsewhere. It's owner-only and holds no API keys or tokens.

## Approving in chat

If your chat app doesn't render cards or approval boxes, you approve right in the chat:

1. In your own terminal, on the machine that runs the server, run `pnpm approval:setup` and scan the QR code with your authenticator app. Don't let your agent run it: it shows a secret.
2. Restart the server. Optionally set `MERCURY_MCP_APPROVAL=chat`.
3. When your agent shows a card, reply with the card's code and the 6-digit code from your app: `C745-9B56 482913`.

Your agent passes your reply along. It can copy the card's code, but it can't make up the 6-digit code. Each 6-digit code works once, and five wrong ones lock chat approval for 15 minutes.

| Env var                         | Default               |                                                                                                             |
| ------------------------------- | --------------------- | ----------------------------------------------------------------------------------------------------------- |
| `MERCURY_MCP_CLIENT`            | `cli`                 | `fake` = in-memory Mercury                                                                                  |
| `MERCURY_MCP_EXEC`              | `request`             | `request` = Mercury approval request (no IP allowlist needed). `direct` = execute (IP-allowlisted token)    |
| `MERCURY_MCP_DRY_RUN`           | off                   | `1` = never spawn write commands                                                                            |
| `MERCURY_MCP_ENVIRONMENT`       | `production`          | `sandbox` passes `--environment sandbox` to the CLI                                                         |
| `MERCURY_MCP_MAX_TRANSFER`      | `25000`               | per-proposal ceiling, dollars                                                                               |
| `MERCURY_MCP_PAYMENT_METHODS`   | `ach,realTimePayment` | allowed methods                                                                                             |
| `MERCURY_MCP_METADATA_APPROVAL` | on                    | `off` lets note, category, and receipt edits skip the dialog. Money movement **always** asks                |
| `MERCURY_MCP_RECEIPT_DIR`       | unset                 | receipts must live under this directory                                                                     |
| `MERCURY_MCP_APPROVAL`          | `auto`                | `card`, `chat`, `dialog` (MCP approval box), or `browser`. `auto` = card, else chat, else box, else browser |
| `MERCURY_MCP_APPROVAL_SECRET`   | unset                 | authenticator secret for chat approval, if not in the keychain. Prefer `pnpm approval:setup`                |
| `MERCURY_MCP_STATE_DIR`         | see below             | where approval state shared by all server processes lives. `memory` = this process only                     |
| `MERCURY_MCP_LOOPBACK_APPROVER` | on                    | `0` = never open the browser approval page                                                                  |

## Tools

| Tool                                                    | Effect                                                                                                     |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `list_accounts`, `list_recipients`, `list_transactions` | Read only, masked. Third-party memo text is labeled `[untrusted]`.                                         |
| `propose_transfer`                                      | Card for moving money to your own account or an **existing** recipient (no recipient creation, by design). |
| `propose_transaction_update`                            | Card for a note and/or category change.                                                                    |
| `propose_receipt_attachment`                            | Card for attaching a PDF or image. The file is fingerprinted, and a changed file is refused.               |
| `execute_proposal`                                      | Takes `proposal_id`, plus your chat reply as `approval` when you approve in chat. Runs that proposal once. |
| `approve_from_card`                                     | Pressed by you on the card. Hidden from the agent, and listed only for chat apps that render cards.        |
| `get_proposal`, `cancel_proposal`                       | Inspect, or kill for good.                                                                                 |

---

🍫 **One more?** [Why this is a proof of concept](LIMITS.md): what stops it from running for real today.
