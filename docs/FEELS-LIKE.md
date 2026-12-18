# 🍿 What it feels like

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

---

🥨 **One more?** [Try it with your agent](TRY-IT.md): two minutes, pretend Mercury, no real money.
