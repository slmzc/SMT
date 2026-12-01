# Known limitations
- A wallet address does not necessarily represent one person or entity; on-chain data cannot show off-chain identity or intent.
- Shared funding/counterparties can occur for unrelated wallets (relevant from M3/M6).
- Signals and scores are research indicators, not predictions or guarantees.
- Wallet PnL can be incomplete (missing prices/transfers/migrations/decimals/provider coverage) — metrics from M2 carry coverage labels.
- Provider APIs have latency, missing history, quotas and schema changes.
- Current build: no provider connected; Supabase adapter untested against a live project; interim shared-password auth.
- M3: Helius TRANSFER parsing follows the documented response shape but is untested against the live API. Funding = earliest *observed* incoming SOL; it is called "first funding" only when history was fully fetched inside the time window.
- M3: Built-in known entities are protocol programs only. Exchange/bridge/treasury/faucet addresses must be added and verified by the user; the hub rule (seen by ≥ 6 traced wallets) catches unlabelled infrastructure only within one trace.
- M3: Token-transfer amounts are not priced, so token-only edges have no SOL value; thresholds use SOL totals or transfer counts.
- M3: The daily API budget is checked before and enforced during a run, but concurrent runs can slightly overshoot it.
- M4.3: Seed-list addresses are user-supplied and never presented as observed on-chain. `monitored-counterparties` / `funders` only see relationships already stored by M3 traces (they never call a provider), so they find nothing until wallets are monitored and traced. A transfer or funding edge is a lead, not proof of common ownership. `cluster-members` is unavailable until M6. Seed import is disabled in demo mode.
- M4.7: `qualified` means only that a candidate passed the preliminary screen `qual-1` (>= 10 swaps, >= 3 distinct tokens, >= 3 active days from the fetched history). It is not a score, not a ranking and never "smart money"; scoring is M5. Counts come from at most `SMIA_CANDIDATE_MAX_PAGES` pages of swap history (default 2 = about 200 swaps), so a busy wallet's history is usually **partial**; a partial wallet below the thresholds is rejected as `insufficient_observed_data`, which does not mean the wallet is weak. Retry policy: initial attempt + 3 retries (5 m, 30 m, 2 h), then `retry_exhausted`. Investigation is manual from `/radar` until the M4.8 tick endpoint.
- M4.4: Helius token-mint `SWAP` queries (`fetchTokenSwapHistory`) follow an unverified assumption that `/v0/addresses/{mint}/transactions?type=SWAP` returns token swaps newest-first (verify locally with `scripts/probe-helius.mjs` → `docs/providers.md`). When `reachedEnd === false`, early buyers are not claimed (`Earliest observed (launch not reached)`). Token scanning is Solana-only and disabled in demo mode.

## M4 — Autonomous candidate discovery (v0.4.0 candidate)

Live status: **M4.10d (live verification) has not been run.** Everything below marked unverified has only run against
mock providers or PGlite (see `docs/providers.md`, "M4.10d").

- **No score, no "smart money".** `qualified` means only that a candidate passed the preliminary screen `qual-1` (>= 10 swaps, >= 3 distinct tokens, >= 3 active days). It is not a score or a ranking; scoring is M5. Priority is a processing order only.
- **Partial history.** Counts come from at most `SMIA_CANDIDATE_MAX_PAGES` pages (default 2, about 200 swaps), so a busy wallet's history is often partial. A partial wallet below the thresholds is `insufficient_observed_data`, which does not mean the wallet is weak. Rate-limited fetches keep the partial trades they stored, but the candidate is retried rather than judged.
- **Seed lists and internal sources.** Seed addresses are user-supplied and never shown as observed on-chain. `monitored-counterparties` / `funders` only use relationships already stored by M3 traces (0 provider calls); a transfer or funding edge is a lead, not proof of common ownership. `cluster-members` is unavailable until M6. Seed import and token scans are disabled in demo mode.
- **Recurrence** discovers repetition only (>= 2 distinct mints in stored early / launch / top-trader events); it says nothing about profit.
- **Unverified against live services (M4.10d not run):** Helius token-mint `SWAP` query and newest-first ordering, `sort-order=asc`, DAS `getTokenAccounts`, real rate-limit behaviour; the Supabase adapters (candidates, runs, settings, audit) and RPCs (`claim_candidates`, `start_discovery_run`, `reserve_provider_usage`, `release_provider_usage`) beyond the PGlite tests; migrations 0005–0010 on a real project.
- **Concurrency is not proven.** PGlite has one connection, so parallel claims and parallel `reserve_provider_usage` are proven sequentially / with `Promise.all`, not with real concurrent connections. Automation reservations touch two usage rows one after the other; each step is atomic and a partial grant is handed back, but a crash between the steps can leave a few calls reserved until the UTC day ends.
- **Repository contract.** The shared `DiscoveryRepository` contract suite runs only against the Memory implementation; the Supabase adapter is covered through the SQL tests.
- **Tick.** The tick's queue summary is not stored on the `discovery_runs` record (it is in the tick result only). Vercel Cron sends GET and the endpoint accepts POST only: use GitHub Actions (documented) or add a small wrapper (not shipped, untested).
- **Estimated metrics.** Preliminary metrics on a candidate are Estimated and carry a coverage badge (COMPLETE / PARTIAL); a candidate without a snapshot shows "not investigated yet", never a placeholder number.
