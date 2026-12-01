# Metric definitions (M2)

All wallet performance numbers are **estimates derived from provider swap data**. They are research indicators, not guarantees.

| Metric | Definition | Label |
|---|---|---|
| Trades / tokens / active days | Counted from stored swap legs | Observed |
| Realized PnL (SOL / USD) | Sum over sells matched to earlier buys, FIFO lots, **per quote currency** (SOL and USDC/USDT are never mixed) | Estimated |
| ROI | Realized PnL ÷ matched cost | Estimated |
| Win rate | Share of (token × quote) realized results with PnL > 0. **Withheld below 10 results.** | Estimated |
| Avg holding time | Quantity-weighted time between matched buy lot and sell | Estimated |
| Realized drawdown | Largest peak-to-trough fall of cumulative realized SOL PnL (ignores unrealized moves) | Estimated |
| Top position share | Largest open position ÷ total open SOL cost basis | Calculated |

## What is deliberately excluded or flagged
- **Unmatched sells** (no earlier buy in the fetched history): excluded from PnL, counted and shown.
- **Token-for-token swaps**: no SOL/USD price → balances move, PnL excluded ("unpriced").
- **Unrealized PnL**: not computed (needs live prices — M7). Open positions show cost basis only.
- **Fees, slippage, priority fees**: not modelled. Floating-point arithmetic.
- **Partial history**: a refresh is capped at `HELIUS_MAX_PAGES` pages. If the provider's history end wasn't reached, or a rate limit hit, the profile shows a "partial history" banner and stores `historyComplete: false` with the snapshot.
- **Unparseable swaps** (multi-asset routes, unexpected shapes) are listed in coverage with a reason, never turned into guessed trades.

## Provider assumptions (Helius, unverified live)
Enhanced Transactions `GET /v0/addresses/{address}/transactions?type=SWAP&limit=100&before=…`; swap legs read from `events.swap`
(`nativeInput/Output`, `tokenInputs/Outputs[].rawTokenAmount`). Schema changes or missing fields degrade to "unparsed", visible in coverage.
