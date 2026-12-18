# 🍫 Why this is a proof of concept

It works end to end against a pretend Mercury. But today's technical constraints keep it from being something you'd point at real money:

1. **Mercury's money-moving keys are tied to IP addresses.** Direct mode still needs a fixed, allowlisted machine. The default mode avoids this by only creating approval requests.
2. **It talks to Mercury through the CLI, untested live.** The commands come from reading the CLI's source. Two details are guesses: whether money commands accept `--yes`, and the exact list output format.
3. **Approval boxes depend on your agent.** Not every agent can show the in-chat box. The fallback page opens on the machine running the server, so you have to be at that machine.
4. **Mercury's approval doesn't know about your code.** Your yes in chat and Mercury's approval in the app are linked only by a request ID. Mercury can't check that the request matches the card you approved.
5. **Suggestions live in memory, in one process.** A restart forgets them. That fails safe, but it can't run as several copies.
6. **The card is plain text.** Your agent relays it, so a confused agent could describe it wrong in chat. The approval box shows the real card, but only if your agent supports it.

We're checking these one by one against real Mercury with [the go-live checklist](GO-LIVE.md).

Most of these go away if this lives inside Mercury: [For the Mercury team](UPGRADE.md) shows how.

---

🍽️ That was the last one. [Back to the start](../README.md).
