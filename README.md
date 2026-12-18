# Ask your assistant to move money. Approve it yourself.

<a href="https://matsilva.github.io/mercury-mcp/zine/"><img src="docs/zine/zine.png" width="900" alt="Cover of the zine The Wells Fargo top-up: a paper plane carries $2,500 from one bank to another."></a>

<sub>✨ [Click through the zine](https://matsilva.github.io/mercury-mcp/zine/), one slide at a time. You get to approve the transfer, then try to break it.</sub>

I run my day through grokbot, my AI assistant. When I asked it to top up my Wells Fargo account from Mercury, it hit three walls:

1. **Mercury's MCP could only read.** grokbot could see every balance, but couldn't move money, add a note, or attach a receipt.
2. **So grokbot had to use the Mercury CLI,** with a write-scoped API key.
3. **That key only works from allowlisted IP addresses.** So I kept a MacBook running all the time, just so grokbot could reach it. And nothing made grokbot ask me before it typed `y`.

This project is the version I wanted: grokbot **suggests**, I **approve**, and the money moves **once**. By default it only creates Mercury approval requests, and Mercury's keys for those don't need an IP allowlist, so the always-on MacBook can retire.

## What it feels like

```
you        Top up my Wells Fargo with $2,500 from Mercury.

grokbot    Here's the plan. Nothing has moved yet.

             $2,500.00   Ops Checking ••4410  →  Wells Fargo ••4821
             Ops balance after   $18,240.12 → $15,740.12
             Approval code       2533-BFEF

           ┌ approval box, shown only to you ───────────┐
you        │ type 2533-BFEF to approve:  2533-BFEF  ✓   │
           └────────────────────────────────────────────┘

grokbot    Sent. Mercury will ask you to approve it in the app.
```

## Three promises

1. **You see the result first.** Every write starts as a card with the amount, both accounts, and your balance after.
2. **Only you can approve.** The approval box goes to you. grokbot has no tool that approves.
3. **Your approval works once, for that exact transfer.** Change a cent and it's refused. Use it twice and it's refused.

And the boring-but-vital parts: API tokens come only from your keychain or environment, and never show up in logs or chat. Account numbers show only their last 4 digits.

## Try it in a minute

No Mercury account needed. Nothing real is touched.

```bash
pnpm install
pnpm demo    # watch the whole story, against a pretend Mercury
pnpm check   # lint, types, and 80 tests
```

## For the Mercury team

Mercury's MCP has since gained write tools that send transfers to the Mercury app for approval ([docs](https://docs.mercury.com/docs/supported-tools-on-mercury-mcp), December 2026). That's the right foundation. This adds the step before it: the preview card and an approval tied to one exact transfer. By default, an approved card becomes a regular Mercury approval request.

Today it drives the Mercury CLI, but every tool talks to one small interface, [`MercuryClient`](src/client/MercuryClient.ts). Plug in the API client your MCP already uses and the tools, cards, and approvals stay the same. [UPGRADE.md](docs/UPGRADE.md) walks through it.

## Read more

- [Setup](docs/SETUP.md): connect it to Claude or another MCP client, settings, and the tool list
- [How it works](docs/HOW-IT-WORKS.md): one transfer step by step, and the code layout
- [Security](docs/SECURITY.md): threats, token setup, and what's still risky
- [Tests](docs/TESTS.md): what the 80 tests prove
- [Upgrade path](docs/UPGRADE.md): moving this into Mercury's MCP

## Honest limits

- It hasn't run against a live Mercury account. The CLI commands come from reading its source, and two details are unverified (a `--yes` flag and the list output format).
- Proposals live in memory, so a restart forgets them. That fails safe: nothing runs without a new approval.

<sub>An unofficial proof of concept by a Mercury customer ([Mat Silva](https://x.com/matsilva)). Not affiliated with or endorsed by Mercury. MIT licensed.</sub>
