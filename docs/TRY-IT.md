# Try it in a minute

No Mercury account needed. Nothing real is touched.

```bash
pnpm install
pnpm demo    # watch the whole story, against a pretend Mercury
```

The demo plays out in your terminal:

- grokbot suggests the $2,500 top-up as a card.
- You approve with the code, and Mercury gets an approval request.
- Approving again is refused.
- A sneaky memo asking for $9,000 gets declined.
- A card whose balances went stale is thrown out.
- The ledger shows exactly one request reached (pretend) Mercury.

Want proof it holds up? `pnpm check` runs lint, types, and 80 tests.

---

🍟 **One more?** [How it works](HOW-IT-WORKS.md): follow one transfer from suggestion to Mercury.
