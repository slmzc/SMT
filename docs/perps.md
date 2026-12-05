# Top position holders (perps, v0.7.40, names v0.7.43)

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

## Names (v0.7.43)
- A trader's name is automatic (the leaderboard display name, or a label the app already holds for that address on Ethereum, Base or BNB) or the user's own. The user's name always wins; "Remove name" keeps the trader unnamed and the automatic name does not come back (migration 0042 `label_source`).
- The page shows one profile card per followed trader (account value, positions with price, holdings, value, unrealized result, leverage), named traders first, then position changes grouped per address in the same order.

## Automatic update while the page is open (v0.7.44)
The page shows a "Live" indicator. Every 45 seconds (hidden tabs skipped) it asks the server to read the least recently read traders (up to 20) if the oldest reading is older than `perpAutoMinutes` (default 5; 0 = redraw only), then redraws from stored data. The server allows one such run at a time and one per minute. The same applies to the Bitcoin page (`btcAutoMinutes`, 15 wallets per round). The scheduler job still does the reading when no page is open. Live mode only.
