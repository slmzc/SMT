# Profiles and early-buyer clues (v0.7.22)

- **Profile** (`/entity/<address>`): groups a likely main wallet with the wallets it paid (funding trail). This is inference, not proof of one owner. Figures cover at most 8 wallets; balances at most 4 (2 Helius calls each, within the daily budget, cached 5 minutes).
- **Clues** (token page): same second (3+ wallets), same size within 2% and 60 s (3+), same funder (2+), direct money with the creator, same trading hours (20+ trades each, concentrated, cosine similarity 0.9+). Launch bots and time zones can cause these by chance.
- **Measured score**: share of a wallet's signalled tokens that rose after 24 h against the share of all buy signals, one-sided exact binomial, 5% level, 10+ tokens. With many wallets listed some pass by chance. Fees, slippage and delay are ignored.
