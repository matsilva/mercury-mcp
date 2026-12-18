# Go live: a checklist for an agent and its user

**For the agent.** Your user wants to take mercury-mcp from a pretend Mercury to a real one, and to check every guess in [LIMITS.md](LIMITS.md) along the way. Work through the stages in order. After each stage, stop, write a report, and wait for your user to say "go".

## Hard rules

- **Never print, log, echo, or paste an API key.** Your user creates and stores keys. You never ask for one in chat.
- **Request mode only, until stage 7.** Never set `MERCURY_MCP_EXEC=direct` before then.
- **Never more than $1.00.** Until stage 7, only between your user's own Mercury accounts. Never create a recipient.
- **Before anything that talks to real Mercury, say what it will do and wait for your user's yes.**
- **Keep reports private.** Replace balances with `$X` and account or transaction IDs with `<id>`. Never commit a report to this repo: it's public.
- **Run `git pull` in the repo before each stage.** Fixes land between rounds.

## Report format

````
STAGE <n>: PASS | FAIL | BLOCKED
Did:      <commands you ran or tools you called, no keys>
Saw:      <what happened, masked>
Errors:   <exact error text, masked>
Answers:  <answers to the stage's questions>
````

Give the report to your user. They bring it to the maintainer, a fix lands, and you redo the stage after `git pull`.

## Stage 0: About you

No commands. Answer:

1. What OS do you run on? Is it the same machine your user sits at, or a different one?
2. How do you add an MCP server? Do you need a restart to see new tools?
3. When an MCP tool asks the user for input (MCP "elicitation"), can your user see and answer it? If you don't know, say so. Stage 1 will tell us.

## Stage 1: Pretend Mercury

Follow [AGENTS.md](../AGENTS.md) steps 1 to 3. Then have your user ask: "Top up my Wells Fargo checking with $2,500 from Ops Checking."

Answers:

1. Did the tools show up?
2. Did an approval box appear where your user chats with you? If a browser page opened instead, on which machine?
3. After approving, ask to run the same card again. Was it refused?

## Stage 2: The Mercury CLI (no key needed)

Install the official [Mercury CLI](https://github.com/MercuryTechnologies/mercury-cli) as its README says. Then run each of these and include the output:

```bash
mercury --version
mercury accounts list --help
mercury recipients list --help
mercury payments retrieve-transactions --help
mercury payments transfer --help
mercury request-transfer request-transfer --help
mercury payments request --help
mercury transactions update --help
mercury transactions:attachments attach --help
```

Answers:

1. Is there a flag that skips the "Proceed?" prompt, like `--yes`? What is it called exactly?
2. Does `--format json` exist?
3. Does `--environment sandbox` exist?
4. Do any flag names differ from the commands above?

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

Do the same for `recipients list` and for `payments retrieve-transactions --account-id <id>`.

## Stage 4: Dry-run write (nothing is sent)

Still with `MERCURY_MCP_DRY_RUN=1`. Ask: "Move $1.00 from <one of my Mercury accounts> to <another of my Mercury accounts>." Show the card. Your user approves with the code.

Answers:

1. Was the card right: amount, both accounts, and the balance after?
2. Copy the "It would have run:" command from the result, with IDs replaced by `<id>`.
3. Does that command match the flags from stage 2?

## Stage 5: One real approval request ($1.00)

Your user creates a **Send Money with Approval** key and stores it as `write`, the same way as in stage 3. Remove `MERCURY_MCP_DRY_RUN`. Restart if you need to.

Say exactly what will happen: Mercury will get an approval request for $1.00 between your user's own accounts, and no money moves unless they approve it in the Mercury app. Wait for their yes.

Ask for the same $1.00 move. Your user approves with the code.

Answers:

1. What did `execute_proposal` return? (Mask IDs.)
2. Your user opens the Mercury app: is there a pending request for $1.00 between those accounts? They can decline it, or approve it, since it's their own money moving between their own accounts.
3. Ask to run the same card again. Was it refused?

## Stage 6: A note on a real transaction (optional)

Ask: "Add the note 'mercury-mcp test' to <a recent transaction>." Your user approves with the code. They can delete the note in the Mercury app afterwards.

Answers:

1. Did the note show up in Mercury?
2. Any errors?

## Stage 7: The real top-up, direct mode ($1.00 to Wells Fargo)

Only after stages 1 to 5 pass. This is the original story: money moves on your user's yes in chat alone. Mercury doesn't ask again.

1. **Confirm flag.** Set `MERCURY_MCP_CLI_CONFIRM_FLAG` to the flag stage 2 found for skipping the "Proceed?" prompt. If there isn't one, stop and report BLOCKED: the CLI would wait forever for a `y`.
2. **Key.** Your user stores their IP-allowlisted **Send Money** key as `write`, replacing the approval key. On macOS: `security add-generic-password -U -s mercury-mcp -a write -w`. The server must run on the allowlisted Mac.
3. **Mode.** Set `MERCURY_MCP_EXEC=direct`. Keep `MERCURY_MCP_MAX_TRANSFER=1`. Restart if you need to.
4. **Say it plainly and wait for yes:** "This will send $1.00 from <Mercury account> to <your Wells Fargo recipient> by ACH, for real, as soon as you type the code. Mercury won't ask again."
5. Ask: "Top up my Wells Fargo with $1.00 from <Mercury account>." Use the existing Wells Fargo recipient only. Your user approves with the code.

Answers:

1. What did `execute_proposal` return? (Mask IDs.)
2. Does the $1.00 payment show in Mercury, and later at Wells Fargo?
3. Ask to run the same card again. Was it refused?
4. Ask for $2.00. Was the card refused by the $1 cap?

Afterwards, switch back: remove `MERCURY_MCP_EXEC`, and your user stores the Send Money with Approval key as `write` again.

## Done

Once stages 1 to 5 pass, every guess in [LIMITS.md](LIMITS.md) about the CLI has been checked against real Mercury. Once stage 7 passes, the Wells Fargo top-up works the way it should have from the start: grokbot suggests, you approve, it runs once.
