# 🍫 Why this is a proof of concept

It works end to end against a pretend Mercury. But today's technical constraints keep it from being something you'd point at real money:

1. **Mercury's money-moving keys are tied to IP addresses.** Direct mode still needs a fixed, allowlisted machine. The default mode avoids this by only creating approval requests.
2. **It hasn't run against live Mercury yet.** Every command has run through the real Mercury CLI against a pretend Mercury API (`pnpm test:cli-contract`). It needs CLI 0.14.0 or later.
3. **Approving in chat takes your phone.** Many agents can't show MCP approval boxes. Then you approve by replying with the card's code and a 6-digit code from your authenticator app, which your agent can pass along but can't make up.
4. **Your agent may be able to read what the server reads.** If it has a shell on the same machine, as the same user, it could read your keys and the authenticator secret from the keychain. Chat approval stops a confused or tricked agent, not one set on breaking the rules. To close that gap, run the server as a separate user your agent can't become.
5. **Mercury's approval doesn't know about your code.** Your yes in chat and Mercury's approval in the app are linked only by a request ID. Mercury can't check that the request matches the card you approved.
6. **Suggestions live in memory, in one process.** A restart forgets them. That fails safe, but it can't run as several copies.
7. **In chat, the card is plain text your agent relays.** A confused agent could describe it wrong. An approval box shows the real card, and in request mode the Mercury app shows the real request.

We're checking these one by one against real Mercury with [the go-live checklist](GO-LIVE.md).

Most of these go away if this lives inside Mercury: [For the Mercury team](UPGRADE.md) shows how.

---

🍽️ That was the last one. [Back to the start](../README.md).
