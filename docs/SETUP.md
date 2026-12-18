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

Real mode needs the [Mercury CLI](https://github.com/MercuryTechnologies/mercury-cli) on `PATH` and tokens in your keychain or environment. See [Creating and storing tokens](SECURITY.md#creating-and-storing-tokens).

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

---

🍫 **One more?** [Why this is a proof of concept](LIMITS.md): what stops it from running for real today.
