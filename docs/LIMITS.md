# 🍫 Why this is a proof of concept

It works end to end against a pretend Mercury. But today's technical constraints keep it from being something you'd point at real money:

1. **Mercury's money-moving keys are tied to IP addresses.** Direct mode still needs a fixed, allowlisted machine. The default mode avoids this by only creating approval requests.
2. **It hasn't run against live Mercury yet.** Every command has run through the real Mercury CLI against a pretend Mercury API (`pnpm test:cli-contract`). It needs CLI 0.14.0 or later.
3. **The approval card depends on your chat app.** The server sends a real card with an Approve button (MCP Apps), but only chat apps that render MCP Apps show it. "Only you can press it" is a promise your chat app keeps, so the card also asks for your authenticator code when you've set one up. Without card support, you approve by replying with the card's code and that 6-digit code.
4. **Your agent may be able to read what the server reads.** If it has a shell on the same machine, as the same user, it could read your keys and the authenticator secret from the keychain. Chat approval stops a confused or tricked agent, not one set on breaking the rules. To close that gap, run the server as a separate user your agent can't become.
5. **Mercury's approval doesn't know about your code.** Your yes in chat and Mercury's approval in the app are linked only by a request ID. Mercury can't check that the request matches the card you approved.
6. **Approval state lives in files on one machine.** Every server process there shares it, with locks so two can't run the same proposal. But it can't span machines: that needs a database, as in [For the Mercury team](UPGRADE.md).
7. **Without card support, the card is plain text your agent relays.** A confused agent could describe it wrong. The approval card comes straight from the server, and in request mode the Mercury app shows the real request.

We're checking these one by one against real Mercury with [the go-live checklist](GO-LIVE.md).

Most of these go away if this lives inside Mercury: [For the Mercury team](UPGRADE.md) shows how.

---

🍽️ That was the last one. [Back to the start](../README.md).
