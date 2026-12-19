# Go live: a checklist for an agent and its user

**For the agent.** Your user wants to take mercury-mcp from a pretend Mercury to a real one, and to check every guess in [LIMITS.md](LIMITS.md) along the way. Work through the stages in order. After each stage, stop, write a report, and wait for your user to say "go".

## Hard rules

- **Never print, log, echo, or paste an API key.** Your user creates and stores keys. You never ask for one in chat.
- **Never run `pnpm approval:setup`, and never read the `approval` keychain item.** Only your user does that, in their own terminal.
- **Approvals come from your user.** When they approve in chat, pass their reply to `execute_proposal` as `approval`, word for word. Never write one yourself.
- **Request mode only, until stage 7.** Never set `MERCURY_MCP_EXEC=direct` before then.
- **Never more than $1.00.** Until stage 7, only between your user's own Mercury accounts. Never create a recipient.
- **Before anything that talks to real Mercury, say what it will do and wait for your user's yes.**
- **Keep reports private.** Replace balances with `$X` and account or transaction IDs with `<id>`. Never commit a report to this repo: it's public.
- **Run `git pull` in the repo before each stage.** Fixes land between rounds.

## Report format

```
STAGE <n>: PASS | FAIL | BLOCKED
Did:      <commands you ran or tools you called, no keys>
Saw:      <what happened, masked>
Errors:   <exact error text, masked>
Answers:  <answers to the stage's questions>
```

Give the report to your user. They bring it to the maintainer, a fix lands, and you redo the stage after `git pull`.

## Stage 0: About you

No commands. Answer:

1. What OS do you run on? Is it the same machine your user sits at, or a different one?
2. How do you add an MCP server? Do you need a restart to see new tools?

## Stage 1: Pretend Mercury, approved on a card in the chat

**Your user** connects their authenticator app (1Password, Google Authenticator, or similar). They do this themselves, in a terminal on the machine that runs the server, because it shows a secret you must never see:

```bash
cd /path/to/mercury-mcp && git pull && pnpm install && pnpm approval:setup
```

It shows a QR code to scan, checks one code from the app, and stores the secret in the keychain.

Then follow [AGENTS.md](../AGENTS.md) steps 1 to 3 with `MERCURY_MCP_CLIENT=fake` in the server's environment, and nothing else about approval. Restart the server so it picks up the new version. Have your user ask: "Top up my Wells Fargo checking with $2,500 from Ops Checking."

If your chat app renders MCP Apps, the result shows up as an approval card: the amount, from and to, balances after, a box for the 6-digit code, and an Approve button. Your user approves on the card. You can't: the button calls a tool your chat app hides from you. Don't call `execute_proposal` for them.

If no card shows up, your chat app doesn't render MCP Apps yet. Your user can still approve by replying with the card's code and the 6-digit code, like `C745-9B56 482913`. Call `execute_proposal` with `approval` set to that reply, word for word.

Answers:

1. What does the server's startup log say after `approval channel:`? (`card` means your chat app said it renders MCP Apps.)
2. Did an approval card with an Approve button show up in your user's chat? If not, what showed up instead?
3. Your user types a wrong 6-digit code and presses Approve. What did the card say?
4. Then the right code. What did the card say? Did "I approved it on the card." show up in the chat, and did you answer it without your user nudging you?
5. Ask to run the same card again. Was it refused?
6. Only if no card showed up: did approving by reply work, and was a reply of just "yes" refused?

## Stage 2: The Mercury CLI against a pretend Mercury API (no key needed)

From here on, run the server and the Mercury CLI on the same machine as in Stage 1. Through Stage 6 that can be any machine: the keys they use have no IP allowlist. Stage 7 needs that machine's public IP on the key's allowlist.

The server needs Mercury CLI 0.14.0 or later. Ask your user first, then upgrade:

```bash
mercury upgrade
mercury --version
```

Then run the contract test. It runs your real `mercury` binary against a pretend Mercury API on `127.0.0.1`, with a fake key, and checks every request the CLI sends. It runs write commands, but they can only reach that local mock. Nothing goes to Mercury.

```bash
cd /path/to/mercury-mcp && MERCURY_CLI_CONTRACT_BIN="$(command -v mercury)" pnpm test:cli-contract
```

Answers:

1. What version did `mercury --version` print?
2. Did all 6 contract tests pass? If not, give each failing test's name and error.

## Stage 3: Read real Mercury (read-only key)

Your user, not you, creates a **Read Only** key at Mercury under Settings → API Tokens. They store it as `read` in the keychain:

```bash
# macOS
security add-generic-password -s mercury-mcp -a read -w
# Linux
secret-tool store --label "mercury-mcp read" service mercury-mcp account read
```

Change the MCP server's environment: remove `MERCURY_MCP_CLIENT`, and add `MERCURY_MCP_DRY_RUN=1` and `MERCURY_MCP_MAX_TRANSFER=1`. Keep that $1 cap from here on: the server refuses any card above it. Restart if you need to. Then call `list_accounts`, `list_recipients`, and `list_transactions` with a limit of 3.

Answers:

1. Did each tool work? If not, give the exact error.
2. Do the accounts, recipients, and transactions look right to your user, with numbers masked to the last 4?

If a list fails to parse, show the shape of the raw output. These commands print field names only, never values:

```bash
# macOS (Linux: use "secret-tool lookup service mercury-mcp account read" inside the $( ))
MERCURY_API_KEY="$(security find-generic-password -s mercury-mcp -a read -w)" \
  mercury accounts list --format json | jq '[paths(scalars) | map(tostring) | join(".")] | unique'
```

Do the same for `recipients list` and for `transactions list --account-id <id> --max-items 3`.

## Stage 4: Dry-run write (nothing is sent)

Still with `MERCURY_MCP_DRY_RUN=1`. Ask: "Move $1.00 from <one of my Mercury accounts> to <another of my Mercury accounts>." Show the card. Your user approves in chat.

Answers:

1. Was the card right: amount, both accounts, and the balance after?
2. Copy the "It would have run:" command from the result, with IDs replaced by `<id>`.
3. Does that command match the flags from stage 2?

## Stage 5: One real approval request ($1.00)

Your user creates a **Send Money with Approval** key and stores it as `write`, the same way as in stage 3. Remove `MERCURY_MCP_DRY_RUN`. Restart if you need to.

Say exactly what will happen: Mercury will get an approval request for $1.00 between your user's own accounts, and no money moves unless they approve it in the Mercury app. Wait for their yes.

Ask for the same $1.00 move. Your user approves in chat.

Answers:

1. What did `execute_proposal` return? (Mask IDs.)
2. Your user opens the Mercury app: is there a pending request for $1.00 between those accounts? They can decline it, or approve it, since it's their own money moving between their own accounts.
3. Ask to run the same card again. Was it refused?

## Stage 6: A note on a real transaction (optional)

Ask: "Add the note 'mercury-mcp test' to <a recent transaction>." Your user approves in chat. They can delete the note in the Mercury app afterwards.

Answers:

1. Did the note show up in Mercury?
2. Any errors?

## Stage 7: The real top-up, direct mode ($1.00 to Wells Fargo)

Only after stages 1 to 5 pass. This is the original story: money moves on your user's yes in chat alone. Mercury doesn't ask again.

1. **Key.** Your user stores their IP-allowlisted **Send Money** key as `write`, replacing the approval key. On macOS: `security add-generic-password -U -s mercury-mcp -a write -w`. The server must run on a machine whose public IP is on that key's allowlist.
2. **Mode.** Set `MERCURY_MCP_EXEC=direct`. Keep `MERCURY_MCP_MAX_TRANSFER=1`. Restart if you need to.
3. **Say it plainly and wait for yes:** "This will send $1.00 from <Mercury account> to <your Wells Fargo recipient> by ACH, for real, as soon as you approve. Mercury won't ask again."
4. Ask: "Top up my Wells Fargo with $1.00 from <Mercury account>." Use the existing Wells Fargo recipient only. Your user approves in chat.

Answers:

1. What did `execute_proposal` return? (Mask IDs.)
2. Does the $1.00 payment show in Mercury, and later at Wells Fargo?
3. Ask to run the same card again. Was it refused?
4. Ask for $2.00. Was the card refused by the $1 cap?

Afterwards, switch back: remove `MERCURY_MCP_EXEC`, and your user stores the Send Money with Approval key as `write` again.

## Done

Once stages 1 to 5 pass, every guess in [LIMITS.md](LIMITS.md) about the CLI has been checked against real Mercury. Once stage 7 passes, the Wells Fargo top-up works the way it should have from the start: grokbot suggests, you approve, it runs once.
