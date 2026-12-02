# Live activity monitoring (SMR-M12)

Research and alerting input only. **Nothing in this app places, signs or proposes a trade**, and an observed buy by a Qualified or Elite wallet is not a recommendation.

## How it works
- **Who is watched:** wallets whose lifecycle state (M7) is `elite` (priority tier) or `qualified` (standard tier). `emerging` and `watch` form a low tier that is **off by default** (`SMR_MONITOR_LOW_TIER=true`). `discovered`, `investigating`, `rejected` and `excluded` are never watched. Only active Solana wallets are polled. The older `wallets.is_monitored` flag is unrelated and still only controls scheduled score re-evaluation.
- **Polling, not streaming.** A run (`POST /api/monitor/tick`, or "Run now") picks the wallets that are due, longest-unpolled first, Elite before Qualified, at most `SMR_MONITOR_MAX_WALLETS_PER_RUN`. Each gets `SMR_MONITOR_PAGES_PER_WALLET` provider page(s) of recent swaps (default 1 page = 100 swaps). An event is therefore seen up to one interval after it happened; the feed shows the delay and marks an event `late` when detection took more than twice the tier interval.
- **Enrollment:** the first time a wallet is seen it is *enrolled* (no provider call). Monitoring starts at that moment: swaps before it are history and are never reported as live activity.
- **Events:** a successful swap that the existing normalizer can interpret becomes a `buy` or `sell` event (token, amounts, SOL/USD leg or "unpriced" for token-for-token swaps, DEX source, swap time, detection time). Transfers are not buys or sells. An event is unique per (wallet, signature, token, side): re-reading the same swap never duplicates it. Each poll also re-reads `overlapMinutes` (30) before the watermark so late-indexed swaps are not lost.
- **Gaps are recorded, not hidden:** if the fetched page stops short of the wallet's watermark while older history exists, more than the per-wallet event cap arrived, or the provider rate-limited a partial page, the wallet's gap counter and the run's gap count increase and the page shows it. Raising `SMR_MONITOR_PAGES_PER_WALLET` or the poll frequency reduces gaps at the cost of calls.
- **Failures:** a failed poll doubles the wallet's backoff (5 min up to 6 h). After `SMR_MONITOR_MAX_FAILURES` failures in a row the wallet is **suspended** and is not polled until a person presses Retry. A provider rate limit stops the whole run and is *not* counted against the wallet. Error text is redacted (API keys) and stored on the wallet and run.
- **Budget:** calls are reserved from the daily provider budget before every request (the scheduled tick draws from the automation share, `SMIA_AUTOMATION_SHARE`; "Run now" from the whole cap); unused calls are handed back. When the budget is gone the run stops with status `budget_exhausted`.
- **Controls:** monitoring starts **paused** (so a new deployment spends nothing). Start / Pause and Run now are on `/activity`; per wallet: Mute / Unmute and Retry. A scheduled tick does nothing while paused; "Run now" works while paused because it is an explicit action.
- **Reorgs / retries:** only transactions the provider reports as successful are used; identical events are deduplicated by signature, so a retried or repeated read is harmless. No separate finality tracking exists.

## Scheduling
No scheduler ships in the repository. Call the endpoint from your host's cron (example every 5 minutes):

    curl -X POST https://<your-app>/api/monitor/tick -H "x-smia-cron-secret: $SMIA_CRON_SECRET"

(Use the same header name as `/api/discovery/tick`; see `docs/discovery.md`.) The endpoint answers 404 when `SMIA_CRON_SECRET` is unset and does not use the HTTP Basic password. Choose a cron frequency no longer than the shortest tier interval.

## Data (migration 0025)
`wallet_monitor_control` (paused flag), `wallet_monitor_state` (per wallet: tier, enrolled/watermark times, failures, backoff, suspension, mute, gaps), `wallet_activity_events`, `wallet_monitor_runs` (newest 200 kept by the app). Events are not pruned automatically; plan retention for a long-running deployment.

## Not built / limits
No push or websocket stream; no running position balance per wallet and token (individual buys and sells only); no consensus or signals (M13); no notifications (M16). Helius swap-history paging and response shapes are fixture-tested only, and the Supabase adapter and migration 0025 have not been run against a live project. The monitor does not write into the wallet trade ledger used for PnL; that stays the job of history refresh (M6).
