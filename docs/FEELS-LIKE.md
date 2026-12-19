# 🍿 What it feels like

You ask grokbot: "Top up my Wells Fargo with $2,500 from Mercury." This shows up in the chat:

<img src="card.png" alt="A card reading: Send $2,500.00 to Wells Fargo Checking ••4821, from Ops Checking ••4410, leaving $15,740.12. A box for the code from your authenticator app, an Approve button, and Cancel." width="420">

You type the 6 digits from your phone and press Approve. The card says: "Approved. Now confirm it in the Mercury app."

If your chat app can't show cards, grokbot shows the card as text, and you reply with its code and the 6 digits instead: `2533-BFEF 482913`.

## Three promises

1. **You see the result first.** Every write starts as a card with the amount, both accounts, and your balance after.
2. **Only you can approve.** grokbot can't press Approve: that button calls a tool hidden from it. And it can't make up the 6 digits from your phone.
3. **Your approval works once, for that exact transfer.** Change a cent and it's refused. Use it twice and it's refused.

And the boring-but-vital parts: API tokens come only from your keychain or environment, and never show up in logs or chat. Account numbers show only their last 4 digits.

---

🥨 **One more?** [Try it with your agent](TRY-IT.md): two minutes, pretend Mercury, no real money.
