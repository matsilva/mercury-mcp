# Honest limits

- **It hasn't run against a live Mercury account.** The CLI commands come from reading its source.
- **Two CLI details are unverified:** whether money commands accept `--yes` (configurable with `MERCURY_MCP_CLI_CONFIRM_FLAG`), and the exact shape of list output (the parser accepts several).
- **Suggestions live in memory.** A restart forgets them. That fails safe: nothing runs without a new approval.
- **Approval boxes depend on the MCP client.** Clients without them get a one-time page in your browser instead.

---

🍟 That was the last one. [Back to the start](../README.md).
