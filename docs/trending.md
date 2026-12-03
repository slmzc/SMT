# Trending (v0.7.34)

`/trending?chain=…` notices pools whose trading is speeding up now. It reads GeckoTerminal's keyless
`trending_pools` (sorted by the last 5 minutes) and `new_pools` lists, judges each token, and links to Explore for
early buyers and risk checks. It describes activity; it does not forecast prices.

## Rules (`packages/shared/src/momentum.ts`, `MOMENTUM`)
Minimum activity: liquidity $10k, 5-minute volume $2k, 10 buys in 5 minutes. Then:
- **starting**: price +3% or more in 5 minutes, more buyers than sellers, and 5-minute volume at least 2x the earlier
  part of the hour (a pool under 15 minutes old has nothing to compare with and passes this part);
- **running**: still rising, but already +100% in 1h or +300% in 24h;
- **fading**: -5% or more in 5 minutes after a positive hour.

The thresholds are judgement calls and have **not been backtested**. "Activity strength" (0-100) is a summary of
speed-up, price change, buyer count and liquidity, less 8 per warning. It is not a probability.

## Noticed list
The first sighting of each "starting" token is kept for 48 hours per chain (`analysis_snapshots`, kind `momentum`,
migration 0036), with the prices seen by later checks, so you can judge the detector yourself.

## When it checks
- While the page is open: every 60 seconds (answers are shared for 55 seconds).
- Otherwise only through the scheduler job **Trend detection** (every 5 minutes, five requests, no provider quota). The
  scheduler starts paused and needs an external caller: see `docs/scheduler.md`.
- Telegram messages need alerts ON **and** "trend alerts" ON (both off by default), at most 3 per pass.

## Limits
- Only tokens that GeckoTerminal lists are seen (a few dozen pools per list). A move can be missed entirely.
- Data is cached by the source (about a minute) and the keyless request limit is low.
- Trades can be staged; warnings are hints, not a safety check. "No warning" does not mean safe.
- The noticed list is read, changed and written back: two checks at the same instant can lose one update.
- Not verified against live GeckoTerminal from the build environment.
