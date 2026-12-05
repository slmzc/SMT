# Smart money perps (v0.7.40)

Follows the biggest long/short perpetual positions of Hyperliquid traders and tells what they open, close or change.

- **Source.** hyperscan.com is a HyperEVM explorer; perpetual positions live on Hyperliquid (HyperCore). Data comes from Hyperliquid's public API: `POST https://api.hyperliquid.xyz/info` (`clearinghouseState`) per wallet, and the leaderboard file `https://stats-data.hyperliquid.xyz/Mainnet/leaderboard` (not in the official docs; about 40 MB; may change). No key.
- **Who is followed.** The app's screen of the leaderboard (account value at least `perpMinAccount`, profit this month and overall, ranked by month profit, top `perpTraders`), plus wallets the user adds with a name. A trader can be paused, renamed or removed with its history.
- **What is told.** Between two readings: opened, closed, increased, reduced, flipped (long to short), leverage changed. Positions under `perpMinPosition` and size changes under `perpMinChangePct` are ignored. The first reading is only a baseline.
- **Stored (migration 0040).** `perp_traders`, `perp_positions` (latest), `perp_events` (never rewritten), `perp_history` (every reading with its full position list).
- **Run.** Scheduler job `perps` (every 15 minutes; needs live mode and the scheduler running) or "Check now". At most 60 traders per run, in the order least recently read.
- **Alerts.** Telegram, off by default: needs Alerts ON plus the separate switch on the Alerts page. One message per run, at most 8 lines.

## Limits
- Positions are snapshots at check time; changes between two checks are not seen. A vanished position may be closed or liquidated (flagged when it was near its liquidation price).
- The realized result of a closed position is not known; only its last unrealized profit.
- "Smart" is the app's own screen, not a forecast.
- The public endpoint has a shared per-IP rate limit; a 429 is recorded and retried at the next run.
- Not verified against the live service from the build sandbox; the leaderboard file is undocumented.
