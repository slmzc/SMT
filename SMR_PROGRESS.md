# SMR_PROGRESS.md — SMR 2.0 checkpoint (resume file)

## Status after v0.7.24 (richer profile, 2026-12-02)
- Profile actions do not use revalidatePath; `ReloadForm` reloads. The wallet page forms were not changed. No migration; next free: 0031.

## Status after v0.7.23 (simpler menu, 2026-12-02)
- Menu order lives in `EVERYDAY` in `components/shell.tsx`. Nothing deleted; no migration (next free: 0031). Pages were not merged.

## Status after v0.7.22 (profiles, clues, measured score, Tamil, 2026-12-02)
- `entity-intel.ts`, `lib/entity.ts`, `lib/holdings.ts`, `components/expand-graph.tsx`, `components/t.tsx`. No migration; next free: 0031.
- Profile grouping and every buyer clue are inference. Holdings are not stored (5 minute cache).
- Still English: composed sentences, server messages. Verify live: holdings, prices.

## Status after v0.7.19 (alerts and signal results, 2026-12-02)
- Built: M16 Telegram alerts (default OFF), signal log with 1h/24h/7d outcomes, sell/move panel, status card, entry market cap, radar risk warnings, bot filter, weak exchange matching. See `docs/alerts.md`.
- Migration 0030 added. Next free migration: 0031.
- Not verified live. Backtesting is still partial (no fees/slippage, no stored-history replay).

## Status after v0.7.15 (LK time, dev, visuals, 2026-12-02)
- `lk-time.ts` (display only; add new dates through `lib/format.ts`), `token-dev.ts` (stored as discovery source `token-dev`), `components/viz/*`, `dev-card.tsx`. No migration; next free: 0030.
- Verify live: that the first transaction returned for a mint is its creation (long-lived tokens beyond the paging limit give no dev by design).
- Tokens analyzed before 0.7.15 need "Update / continue analysis" once to get a dev.

## Status after v0.7.14 (names + buy radar, 2026-12-02)
- `name-service.ts`, `buy-radar.ts`, `lib/sns.ts`, `lib/buy-radar.ts`, `/api/webhooks/helius`. No migration; next free: 0030.
- Verify live first: SNS proxy v2 (experimental; the new `.sol` is expected Q4 2026 to Q1 2027, re-check `name-service.ts` then), Helius enhanced webhook payload and auth header (Helius names "Parsed Streams" as successor).
- The Helius webhook address list is maintained by hand. Notifications (M16) are still not built.

## Status after v0.7.12 (token analysis, 2026-12-02)
- `token-analysis.ts`, `network-graph.ts`, `swap-balance.ts`, `/winners`, bubble maps. No new migration; next free: 0030 (0029 still required).
- Verify live first: Helius `/v0/addresses/{mint}/transactions?sort-order=asc` and the balance-change parser. Helius documents "Parsed Events" as the successor of the Enhanced Transactions API: plan a migration.
- The analysis is button/intake driven, not a scheduled job.

## Status after v0.7.11 (ease of use, 2026-12-02)
- Token names (`token-identity.ts`, `lib/token-names.ts`), connection picture (`flow-graph.ts`, `relationship-graph.tsx`), `/search`, new home page. Migration **0029**. Next free migration: 0030.
- Apply 0029 on a live database; without it addresses are shown instead of names.
- Partial/planned milestones are unchanged from v0.7.10 (M15, M17, M18 partial; M16 not started).
- NOT verified live: DexScreener `/tokens/v1` and Helius `getAssetBatch` responses (parsers are fixture-tested).

## Status after v0.7.10 (SMR-M14 completed + settings page, 2026-12-02)
- M14 **done**; `/settings` and `/queue` are live. Migration **0028**. Next free migration: 0029. See `docs/scheduler.md`.
- Remaining partial: M15 (Early Entry / Emerging / Elite views, saved filters), M17 (backtest wiring to stored data and UI, token-signal horizon evaluation, issues list), M18 (restore not rehearsed; scheduler example shipped but not run). Not started: M16.
- Biggest open risk: nothing has been run against live Supabase, Helius or DexScreener.

## Status after v0.7.9 (SMR-M13 completed, 2026-12-02)
- M13 is now **done** (`consensus.ts`, migration **0027**, `/signals`, `POST /api/signals/tick`). See `docs/signals.md`. Next free migration: 0028.
- Apply 0027 before opening `/signals` live. Signals need monitoring started (M12) and Qualified/Elite wallets (M7).
- NOT built: settings UI for window/cooldown, automatic token screening, notifications (M16).
- Remaining partial: M14, M15, M17, M18. Not started: M16.

## Status after v0.7.8 (SMR-M9 completed, 2026-12-02)
- M9 is now **done**: backtracking campaigns (`backtrack.ts`, migration **0026**, `/campaigns`, `POST /api/campaigns/tick`). See `docs/backtracking.md`. Next free migration: 0027.
- Apply migration 0026 before opening `/campaigns` on a live database (the page reads the new table).
- NOT built: automatic selection of "winner" tokens (the user picks them), campaign export. NOT run: live Supabase / live Helius.
- Remaining partial: M14, M15, M17, M18. Not started: M13, M16.

## Status after v0.7.7 (SMR-M12 completed, 2026-12-02)
- M12 is now **done**: bounded polling monitor for Elite (priority) / Qualified (standard) wallets (Emerging/Watch optional, off by default), deduplicated buy/sell activity events with detection delay, backoff + suspension, recorded gaps and rate limits, daily-budget reservation per call, mute/retry/pause controls, `/activity` page, `POST /api/monitor/tick`. Migration **0025**. Next free migration: 0026. See CHANGELOG 0.7.7 and `docs/monitoring.md`.
- **Monitoring starts PAUSED.** After applying 0025, open `/activity`, press "Start monitoring" and schedule `POST /api/monitor/tick` (same cron-secret header as the discovery tick).
- **Owner decision to confirm:** M12 is marked `done` because its four acceptance criteria are met, but two scope items are NOT built: a running position balance per wallet+token ("position changes" are shown as individual buys and sells) and push/streaming events. Change the status in `apps/web/src/lib/smr-milestones.ts` if you want M12 to stay `partial`.
- Verification: see the final report of this session (`npm ci`, typecheck, lint, tests incl. PGlite SQL suite, build, secret scan). NOT run: anything against live Supabase or live Helius.
- Remaining partial: M9, M14, M15, M17, M18. Not started: M13 (needs M12 events + M10 clusters: now unblocked), M16. Next suggested: M13 (consensus of independent clusters) or M9 (true winner-token backtracking).

## Status after v0.7.6 (SMR-M10 completed, 2026-12-02)
- M10 is now **done**: reproducible clusters (stable `cl-…` key = hash of chain + sorted members, algorithm `cluster-2`, params stored), versioned numbered runs (`wallet_cluster_runs`, newest 20 per chain, run-to-run diff, `building` -> `complete` so a failed rebuild never replaces the last good run), append-only confirm/dismiss feedback (`wallet_cluster_feedback`, audit note 10-500 chars, applies only to the exact member set; changed member set = "Changed since review"). Migration **0024** (backfills old clusters as run 0). See CHANGELOG 0.7.6 and `docs/clusters.md`. Next free migration: 0025.
- **Owner decision to confirm:** M10 is marked `done` because all four acceptance criteria are met, but two scope bullets are NOT built: an interactive graph view and a synchronized-entry signal. If you want M10 to stay `partial` until they exist, change its status in `apps/web/src/lib/smr-milestones.ts`.
- Verification (this session HAD network): `npm ci`, typecheck (web + shared) and the new/changed tests ran for real, including the PGlite SQL suite. Full `npm run ci` result is in CHANGELOG/final report. NOT run: anything against a live Supabase project or live Helius. Apply migration 0024 on live databases.
- Remaining partial: M9, M14, M15, M17, M18. Next suggested: M9 (true winner-token backtracking) or M12 (live monitoring of Qualified/Elite wallets; not started).

## Status after v0.7.5 (SMR-M11 completed + CI fixes, 2026-12-02)
- M11 is now **done**: `entity_labels` + append-only `entity_label_history` (migration **0023**), rank-based resolution (built-in > registry > manual > import > external, then confidence, then date), conflicts/contested display, CSV/JSON import with preview, export, retract/restore with audit note, optional external-source adapter interface. See CHANGELOG 0.7.5 and `docs/labels.md`. Next free migration: 0024.
- Labels only affect discovery when they are confident (>= 0.6) infrastructure labels for addresses the registry does not know; everything else is display-only. No vendor adapter is shipped.
- CI fixes in the same release: backtest test cast (TS2352) and `.gitleaks.toml` allowlist for 8 false positives.
- Verification limits: no network. 34 new shared tests pass through a local vitest shim; shared module and its tests pass strict `tsc`. NOT run: the 0023 SQL tests, web package typecheck/lint/tests, `next build`. **Run `npm ci && npm run ci` first**, then apply migration 0023.
- Remaining partial: M9, M10, M14, M15, M17, M18. Next suggested: M10 (cluster versioning, dismiss/confirm) or M9 (true winner-token backtracking).

## Status after v0.7.4 (SMR-M5 completed, 2026-12-02)
- M5 is now **done**: resumable extraction (saved Helius `before` cursor in `token_extraction_progress`, per-run and total page limits, rate-limit/error handling, parked after repeated no-progress runs), cross-run re-ranking with top-N/window re-applied to the combined set, and a calculated per-buy price (`token_early_buyers.price_per_token`). See CHANGELOG 0.7.4 and `docs/discovery.md` (Resumable extraction). Apply migration **0022**. Next free migration: 0023.
- New env: `SMR_EXTRACTION_MAX_PAGES_PER_RUN`, `SMR_EXTRACTION_MAX_PAGES_TOTAL` (default 30), `SMR_EXTRACTION_MAX_FAILURES` (default 3).
- Verification limits: this session had no network. 559 shared tests (all except the PGlite SQL suite) passed through a local vitest shim and shared `tsc` is clean; the web package, `next build`, lint and the new 0022 SQL tests were NOT run. **Run `npm ci && npm run ci` first.**
- Remaining partial: M9, M10, M11, M14, M15, M17, M18. Next suggested: M11 (label table with provenance + CSV/JSON import) or M10 (cluster versioning, dismiss/confirm).


Spec: *SMR 2.0 Autonomous Smart Money Radar — Complete Milestones (M0–M18)*.
Repo baseline: **SMIA v0.4.2** + unreleased M5a/M5b (SMIA numbering). Stack: Next.js 15 / TypeScript / Tailwind, Supabase (Postgres), Helius, vitest.

> **Two numbering schemes exist. Do not mix them.**
> `ROADMAP.md`, `CHANGELOG.md`, code comments, `docs/*` use **SMIA v1.0** numbers (M0–M14).
> This file uses **SMR 2.0** numbers (M0–M18), written `SMR-Mx`.

## Status after v0.7.3 (SMR-M4 completed, 2026-12-02)
- M4 is now **done**: sellability proxy, unique-buyer and volume-quality rules, thresholds UI with audit history, priority-first queue. See CHANGELOG 0.7.3. Apply migration **0021** on live databases. Next free migration: 0022.
- After upgrading, refresh token research (so snapshots carry buy/sell counts) and re-evaluate tokens; until then the sellability check is "unknown".
- Remaining partial: M5, M9, M10, M11, M14, M15, M17, M18. Next suggested: M5 (cursor resume, per-buy price) or M11 (label tables).

## Status after v0.7.2 (SMR-M1 completed, 2026-12-02)
- M1 is now **done**: provider runtime (cache, request limit, timeout, accounting, redaction), Helius balance adapter, known-entity label provider, provider registry, `/providers` health panel + `/api/health`. See CHANGELOG 0.7.2. No migration (next free: 0021).
- Remaining M1 caveats: adapters fixture-tested only; health is per-process and passive (no active probe, no circuit breaker); the daily budget row still tracks Helius only.
- **Run `npm ci && npm run ci` first** (this session had no network).
- Remaining partial: M4, M5, M9, M10, M11, M14, M15, M17, M18.

## Status after v0.7.1 (M17/M18 partial, 2026-12-01)
- Added `backtest.ts` harness + tests (look-ahead-safe) and `docs/runbook.md`, `docs/backup-restore.md`. M17 and M18 stay **partial** (see tracker gaps).
- Verification limits of that session: no network, so `npm ci` was impossible; the new files were checked with strict tsc and an esbuild/assert shim only. **Run `npm ci && npm run ci` first.**
- Remaining partial: M1, M4, M5, M9, M10, M11, M14, M15 (plus the M17/M18 gaps). Next free migration: 0021.

## Status after v0.7.0 (SMR-M7: score v2 hardening + qualification lifecycle, 2026-12-01)
- **Done:** configurable score-2 (`SMR_SCORE_V2_CONFIG`, weights sum to 100, validated), single-win guard (>50% of profit from one position blocks Elite, >75% also blocks Qualified), spec lifecycle (Discovered, Investigating, Emerging, Qualified, Elite, Watch, Rejected, Excluded) with one-rung moves, hysteresis, confidence minimums and evidence-gate demotion; manual override needs a user actor + note (>= 10 chars), pins the state, and is append-only in history. Migration **0020** (`wallet_lifecycle`, `wallet_lifecycle_history`). Wallet page has the lifecycle panel; manual and scheduled re-evaluation share `reevaluateWallet`.
- **Owner decisions taken (change them deliberately, never silently):** (1) weights = the spec set 25/20/15/10/10/10/5/5, which is what `score-v2.ts` already used; `score-1` in `scoring-config.ts` is untouched. (2) lifecycle states = the spec's eight; the candidate-queue statuses (new/queued/investigating/qualified/rejected/archived) and `wallets.status` remain separate flags and are NOT synchronised with the lifecycle state yet.
- Apply migration **0020** on live databases. Next free migration number: **0021**.
- Known gaps: lifecycle thresholds are code defaults (`DEFAULT_LIFECYCLE_CONFIG`), no settings UI; state change = two Supabase requests, not one transaction; Elite/Qualified wallets are not yet auto-monitored (that is M12); web code in this session was only partially type-checked (see CHANGELOG), run `npm ci && npm run ci`.
- Next suggested (one milestone per session): finish M4 remainder (honeypot proxy, unique-buyer rule, thresholds UI, priority-first queue), or M11 label tables, or M12 live monitoring of Qualified/Elite wallets (now unblocked by the lifecycle).

## Status after v0.6.4 (SMR-M4 completion + SMR-M5, 2026-12-01)
- v0.6.3: `token-qual-3` (market-cap range, pair age, tiers). v0.6.4: `token_early_buyers` (migration **0019**), bounded top-N/window extraction, tagged pools/programs, early-buyer list on the token page.
- Apply migrations 0018 and 0019 on live databases.
- Next: M4 remainder (honeypot proxy, settings UI, priority-first queue), M5 cursor resume, or M11 labels.

## Status after v0.6.2 (SMR-M4 risk checks + override, 2026-12-01)
- Added `token-qual-2` risk checks, `SolanaTokenRiskProvider`, migration **0018**, override UI, effective-status queueing. Apply 0018 on live DBs.
- Next suggested (one milestone per session, per spec): finish M4 (honeypot proxy, age/market-cap rules, tiers) or M11 label tables, then M12.
- Still unverified against live Helius/RPC/Supabase.

## Status after v0.6.0 (audit + repair, 2026-12-01)

**Why the app looked "old":** v0.5.x did not compile (`tsc` errors, missing exports, 3 failing shared tests, 2 failing web tests, a broken
SQL migration `0014`, and a `node:crypto` import that broke `next build`). Hosts therefore kept serving the last good (old) deployment,
and `/` still rendered the old SMIA M0–M14 roadmap. Fixed in 0.6.0; `npm run ci` is now green (typecheck, 467 shared + 109 web tests,
build, secret scan).

- New SMR 2.0 Overview dashboard (`apps/web/src/app/page.tsx`) with live pipeline counts and the honest M0–M18 tracker
  (`apps/web/src/lib/smr-milestones.ts` — **edit this file when a milestone changes**).
- Score v2 sample-size gates; clusters ignore infrastructure/weak edges and no longer duplicate on rebuild.
- Migration 0014 corrected (`claim_next_token_queue_item` joins `tokens`). If 0014 had failed on your database, re-run it, then 0015–0017.

### Known gaps vs the spec (see tracker for the full list)
M4 risk checks (mint/freeze authority, holders) + manual override; M5 top-N/window config; M7 spec lifecycle + audit override;
M9 true winner-token backtracking; M10 versioning + dismiss/confirm; M11 label tables/import; M12, M13, M16 not started; M17 backtests; M18 runbook.
Everything touching Helius / DexScreener / Supabase is still unverified against live services.

> The crosswalk table below is the original SMR-M0 snapshot and is **historical**; use the tracker for current status.

## Status after SMR-M1 (provider abstraction, settings, health)

- Added normalized provider interfaces for token metadata, market/liquidity, wallet balances and labels.
- Added configurable provider selection (`SMR_*_PROVIDER`) and cache limits (`SMR_CACHE_*`).
- Extended `/api/health` with non-secret provider/cache status.
- Provider adapters and live data fetching remain unverified; no discovery or scoring behaviour changed.

## Status after SMR-M0 (audit only — no feature code changed)

| Check | Result (run in this session) |
|---|---|
| `npm ci` | ok |
| `npm run typecheck` | pass |
| `npm test` | shared 435/435, web 101/101 pass (after the fix below) |
| `npm run lint`, `build`, `check:secrets` | **not run in this audit** — run `npm run ci` locally before relying on them |
| Live Helius / Supabase | **never verified** (see `docs/providers.md`, `docs/limitations.md`) |

**Fixed in this session (only code change):** `apps/web/tests/radar-hub.test.ts` failed because the label audit regex
matched the identifiers `profitable` / `unprofitableMultiplier` in `packages/shared/src/score-components.ts`.
Renamed to `positiveRealized` / `nonPositivePnlMultiplier` (behaviour and numbers unchanged; test and CHANGELOG updated).

## Crosswalk: SMR 2.0 milestone → what the repo actually has

Legend: ✅ exists · 🟡 partial · ❌ absent. Evidence = files checked.

| SMR | Scope | State | Evidence / gap |
|---|---|---|---|
| M0 | Audit | ✅ | this file |
| M1 | Provider abstraction, settings, budget | ✅ interfaces/settings/health added; live adapters still unverified | `packages/shared/src/providers.ts` (trade, transfer, token-activity, large-holder interfaces), `apps/web/src/lib/helius.ts`, `budget.ts`, `provider_usage` table, `SMIA_DAILY_API_CAP`, `.env.example`. **Missing:** interfaces for token metadata, market/liquidity, balances, labels; provider selection setting; cache settings; provider health panel (`/api/health` checks DB only). |
| M2 | Token intake (auto + manual) | ❌ | No `tokens` table (migrations 0001–0010). `token-targets-panel.tsx` adds a mint only as a **scan target** (`discovery_targets`) with no name/symbol/decimals/metadata and no intake history. No automatic new-token source. |
| M3 | Token research record + snapshots | ✅ | Metadata and market/liquidity snapshot tables, DexScreener adapters, token detail page and refresh action added. Live provider verification still required. | `/tokens` is a "planned" placeholder in `apps/web/src/lib/modules.ts`. |
| M4 | Token qualification, risk gates, queue | ❌ for tokens | Qualification `qual-1` and the queue exist for **wallet candidates** only (`investigation.ts`, `candidate-state.ts`, `0006`, `0008`). No PASS/FAIL/UNKNOWN token risk checks. |
| M5 | Early-buyer extraction | 🟡 | Qualified-token queue, direct Helius extraction and per-token observations added. Live Helius response-shape verification remains required. | `token-scan.ts` (early buyers / launch participants / top traders) → wallet candidates; `large-holders.ts`. **Gaps:** works from manual targets, not from a qualified-token queue; no per-token trade-observation table; pool/LP tagging only via `known-entities.ts` (public programs) — verify before relying. |
| M6 | Wallet profile & trade reconstruction | ✅ (unverified live) | Unrealized PnL added; live Helius verification still required. | `analytics.ts` (FIFO, 14 fixtures), `0003_wallet_trades.sql`, `history-service.ts`, `app/wallets/[id]/page.tsx`. No unrealized PnL. |
| M7 | Score v2 + lifecycle | 🟡 in progress | `scoring-config.ts` (score-1), `score-components.ts` (3 of 8 components). **Conflicts with spec — see Decisions.** Lifecycle states differ. |
| M8 | Persistent wallet DB, re-evaluation | ✅ | CSV export, bulk status actions and scheduled score-v2 re-evaluation added. | `0001`, memory/supabase repositories: dedupe, provenance, score history, search/sort/paginate, archive-never-reactivates. **No CSV export** (grep found "csv" only in `candidate-view.ts`), no scheduled re-evaluation, no bulk status. |
| M9 | Reverse discovery campaigns | ✅ | Campaign entity, seeds, run/completion checkpoints and `/campaigns` page added. | `recurrence.ts`, token targets. No campaign entity/UI/checkpoints. |
| M10 | Relationships & clusters | ✅ | Relationship tracing existed; connected-component clusters, persistence and `/clusters` page added. | Relationships ✅ (`tracer.ts`, `relationships.ts`, `0004`, `/relationships`). **Clusters absent** (SMIA M6). |
| M11 | Labels, imports | 🟡 | `known_entities`, `known-entities.ts`. No label table with provenance, no CSV/JSON import/export, no external adapter. |
| M12 | Live monitoring | ❌ | Only a `monitored` flag on wallets. No worker, no activity events. |
| M13 | Consensus / signals | ❌ | `/signals` placeholder. |
| M14 | Scheduler / resumable jobs | 🟡 | `discovery-run.ts`, `discovery_runs`, `reserve_provider_usage`, `POST /api/discovery/tick`, pause. Covers discovery only, not a general job table. |
| M15 | Dashboard / UX | 🟡 | `/radar`, candidates, history, settings, wallet pages. Missing views: tokens, clusters, live activity, campaigns, signals. |
| M16 | Alerts (Telegram) | ❌ | Only `TELEGRAM_BOT_TOKEN` commented in `.env.example`. |
| M17 | Backtesting, security | 🟡 | `check:secrets` in CI, deny-by-default RLS, Basic-auth password. No backtest harness. |
| M18 | Deploy & handover | 🟡 | `docs/deployment.md`, `.github/workflows`. No worker/runbook/backup guide. |

## Blockers & confirmed limitations
- Helius endpoints (wallet SWAP, TRANSFER, token-mint SWAP, DAS `getTokenAccounts`) are fixture-tested only. Run `scripts/probe-helius.mjs` with your own key first.
- Supabase adapters never run against a real project; SQL is tested on PGlite only.
- Access control is one shared password until Supabase Auth/RLS.
- **No data source exists for token metadata, market cap, FDV, liquidity or new-pool discovery.** SMR-M2/M3/M4 need a provider choice (e.g. Helius DAS `getAsset` for metadata; DexScreener/Birdeye/Jupiter for market data). Not assumed here.
- Demo data is in-memory and labelled synthetic.

## Decisions needed from the owner (before SMR-M7 work continues)
1. **Score weights.** Spec: early-entry 25 / realized profit 20 / repeatability 15 / risk 10 / meme-small-cap 10 / exit timing 10 / associations 5 / data quality 5. Repo `score-1`: 20/15/15/15/10/10/10/5. Pick one; the other needs a new config version (`score-2`) — never edit `score-1` silently.
2. **Lifecycle states.** Spec: Discovered, Investigating, Emerging, Qualified, Elite, Watch, Rejected, Excluded. Repo candidate states: new → queued → investigating → qualified … (see `candidate-state.ts`) and tiers S/A/B/C. Map or migrate deliberately.
3. **Terminology.** Spec forbids insider claims; repo already uses neutral wording (label-audit test enforces it) — keep.

## Recommended order from here (one SMR milestone per session)
1. **SMR-M1 (finish):** token/metadata/market interfaces + provider status endpoint. Small, unblocks M2.
2. **SMR-M2 → M3:** `tokens` + `token_snapshots` + `token_discovery` tables, manual "Add Token/Contract" (never writes `wallets`), metadata lookup, detail page.
3. **SMR-M4:** token risk gates (PASS/FAIL/UNKNOWN) and token queue feeding existing `token-scan.ts`.
4. Resume **SMR-M7** (components 4–8, penalties, confidence, `scoreWallet`, migration `0011`) after decisions 1–2.
5. Then M8 export/re-evaluation → M12–M16.

Alternative: finish the in-flight scoring (SMIA M5c–M5k) first, since it is already half-built.

## Handoff note for the next session
- Start by reading this file, `ROADMAP.md`, `docs/architecture.md`, `AGENTS.md`.
- Next free migration number: **0011**.
- Version stays **0.4.2** until a milestone is released (`node scripts/version.mjs set`, CHANGELOG, `MILESTONE` in `apps/web/src/lib/version.ts`).
- Run `npm run ci` before and after any change; report only what was actually run.

## Regression checklist (must stay green)
- [ ] `npm run ci`
- [ ] Wallet add/search/archive; archived wallets never reactivated by ingestion
- [ ] Trade history refresh and metrics labels (observed / estimated / calculated)
- [ ] Relationship trace caps and cooldown
- [ ] `/radar` candidates, run now, pause, tick endpoint with and without `SMIA_CRON_SECRET`
- [ ] No secret in `.next/static`; no UI text with "profitable"/"guaranteed"

## Checkpoint v0.7.13

Done: instant address preview, direct add, team detection, wallet record grades, next-token suggestions. Not verified against live Helius / Supabase / DexScreener. Thresholds (TEAM_RULE, grades) are first values and untuned.

## Checkpoint 2026-12-02 — v0.7.16 main wallets
- Done: funding-trail / main-watch (shared), operator views (token, winners, wallet, radar), watch main wallet, webhook TRANSFER handling, follow only 2+ wins, planned-page 404 fix.
- No migration, no new environment variables. Existing Helius webhooks need TRANSFER added to their transaction types.
- Limits: money through exchanges cannot be traced; a transfer does not prove one owner; 3 main wallets checked per run, 24h lookback; not verified against live Helius.
- Observed: redrawing the token page from a server action sometimes stalled in the browser; the watch button avoids that redraw. Other buttons on that page were not tested for it.

## Checkpoint 2026-12-02 — v0.7.17
- Done: 3-step main wallet trail, quiet wallets and successors, sorting on Winning Wallets, token details on top, total supply.
- No migration, no new environment variables.
- Limits: money through exchanges cannot be traced; a successor is an inference; supply, 3-step reads and successor search are not verified against live Helius. Demo data has no moved wallet (covered by a unit test only).

## Checkpoint 2026-12-02 — v0.7.18
- Done: sorting fix in the winner map list, map boxes and funded wallet list. No migration, no new environment variables.

## Checkpoint v0.7.25 (2026-12-02)
EVM phase 1: wallet trade history for Ethereum, Base, BNB (Alchemy). Migration 0031. Unverified live.
Next: balances, token early buyers, money trail for EVM; Helius Parsed Events (credit saving) still open.

## Checkpoint v0.7.26 (2026-12-02)
EVM gaps audited (table in docs/evm-chains.md). Still Solana only: early buyers, money trail, clusters, profile, monitoring/alerts, risk.

## Checkpoint v0.7.27 (2026-12-02)
- Basic EVM versions: `evm-intel.ts` (shared + web lib), `evm-monitor.ts`, `components/evm-intel.tsx`, `evm-activity.tsx`, `app/tokens/evm-actions.ts`. No migration; next free: 0032.
- Still Solana only: radar, signal results, entity profile/graph, automatic discovery. Not verified against live Alchemy / Telegram.
- Also in 0.7.27: `app/manage-actions.ts`, `components/manage-entry.tsx`, `removeWallet`/`removeToken`, public-RPC decimals fallback. 845 shared + 192 web tests pass; demo-mode browser check only.

## Checkpoint v0.7.28 (2026-12-03)
- Done: holdings names/USD, Robinhood Chain, EVM tracing/graph/clusters, timeline, unrealized PnL, activity status, EVM buy radar. Migration 0032; next free: 0033.
- Key files: `lib/evm-transfers.ts`, `lib/evm-radar.ts`, `lib/evm-market.ts`; `TransferHistoryProvider` has `chains`, `normalizeTransfers`, `fundingMayBeHidden`.
- Remaining Solana only: entity page, signal results, automatic discovery, campaigns, backtesting, Winners page, ENS.
- Demo-mode checks only; nothing verified against live EVM providers.

## Checkpoint v0.7.29 (2026-12-03)
- Done: EVM token icons and stored names, saved early buyers / result check / risk (`analysis_snapshots`, `lib/evm-snapshot.ts`), EVM wallet profile (`lib/evm-entity.ts`, `components/evm-profile.tsx`), NATIVE trade verdicts. Migration 0033; next free: 0034.
- Demo-mode browser check only; nothing verified against live providers or Supabase.
- `components/token-card.tsx`, `components/chain-tag.tsx`: token rows on Token Intelligence and Winning Wallets. Winners are still Solana only.

## Checkpoint v0.7.30 (2026-12-03)
- Cluster coins (`shared/cluster-coins.ts`, `lib/cluster-coins.ts`, `components/cluster-coins.tsx`) and EVM winners (`shared/evm-winners.ts`, `lib/evm-winners.ts`, `components/evm-winners.tsx`). No migration; next free: 0034.
- Demo-mode checks only.

## Checkpoint v0.7.31 (2026-12-03)
- `shared/market-providers.ts`, `lib/{geckoterminal,alchemy-prices,market-fallback,market-switches,goplus}.ts`, `components/goplus-card.tsx`. Migration 0034; next free: 0035.
- Nothing verified live.

## Checkpoint v0.7.32 (2026-12-03)
- `shared/verified-coins.ts`, `components/{verified-badge,verified-list}.tsx`. No migration; next free: 0035.
- Next: Explore page, then trend detection.

## Checkpoint v0.7.33 (2026-12-03)
v0.7.33 Explore page done: 878 shared + 201 web tests, demo browser check (desktop, 390px). Not verified live. Apply migration 0035. Next: v0.7.34 trend/pump detection.

## Checkpoint v0.7.34 (2026-12-03)
v0.7.34 trend detection done: 885 shared + 204 web tests, demo browser check. Thresholds not backtested, nothing verified live. Apply migrations 0035 and 0036.

## Checkpoint v0.7.35 (2026-12-03)
v0.7.35: Explore history instead of coin list. Tests and demo browser check pass; not verified live. No new migration.

## Checkpoint v0.7.36 (2026-12-03)
v0.7.36 big holders and early-buyer match: 892 shared + 206 web tests, demo browser check. Not verified live. Apply migration 0037.

## Checkpoint v0.7.37 (2026-12-03)
Cross-network coin view (price, liquidity, spread, saved with history). Migration 0038. Not verified against live DexScreener.

## Checkpoint v0.7.38 (2026-12-03)
Auto-loading, in-place refresh of chain-read sections (explore + saved token page). Migration 0039. Not verified against live providers.

## Checkpoint v0.7.39 (2026-12-03)
Exchange/pool naming + auto labels + list limits for holders and early buyers. Not verified against live providers.

## Checkpoint v0.7.40 (2026-12-05)
v0.7.40 Smart money perps (Hyperliquid public API)

## Checkpoint v0.7.41 (2026-12-05)
v0.7.41 perps action redirect fix

## Checkpoint v0.7.42 (2026-12-05)
v0.7.42 Bitcoin wallet tracking

## Checkpoint v0.7.43 (2026-12-05)
v0.7.43 entity cards, per-address changes, trader naming

## Checkpoint v0.7.44 (2026-12-05)
v0.7.44 auto-updating perps and bitcoin pages

## Checkpoint v0.7.45 (2026-12-05)
v0.7.45 changes inside cards, multi-wallet entities

## Checkpoint v0.7.46 (2026-12-05)
v0.7.46 dashboard polish, in-place forms, pulse panel

## Checkpoint v0.7.47 (2026-12-06)
Design overhaul + ActionForm complete

## Checkpoint v0.7.48 (2026-12-06)
Webhook management from app interface

## Checkpoint v0.7.49 (2026-12-07)
v0.7.49 — Cluster dashboard redesigned for clarity, all build warnings fixed, token intelligence page enhanced

## Checkpoint v0.7.50 (2026-12-07)
Client bundle security fix

## Checkpoint v0.7.51 (2026-12-07)
Login page complete, auth switched from HTTP Basic to custom UI

## Checkpoint v0.7.52 (2026-12-07)
M18 Intelligence + Investigation features

## Checkpoint v0.7.53 (2026-12-07)
Cross-chain token groups + native chain SVG icons across entire app

## Checkpoint v0.7.54 (2026-12-07)
AI integration points across wallet, signals, alerts pages

## Checkpoint v0.7.55 (2026-12-07)
Manual cross-chain linking from token page

## Checkpoint v0.7.56 (2026-12-07)
Dashboard modernization complete

## Checkpoint v0.7.57 (2026-12-07)
BTC Analysis Dashboard with Coinglass derivatives data, Token Intelligence cross-chain grouping, per-network price/liquidity

## Checkpoint v0.7.58 (2026-12-07)
BTC Analysis uses Binance Futures (free, no API key). Cross-chain linking filters occupied chains and auto-removes same-chain conflicts.

## Checkpoint v0.7.59 (2026-12-07)
v0.7.59 — Bybit V5 API migration for BTC Analysis

## Checkpoint v0.7.60 (2026-12-07)
BTC Analysis page redesigned with CoinGecko keyless API + Alternative.me Fear & Greed

## Checkpoint v0.7.61 (2026-12-08)
Pool Monitor feature complete — Python script + web dashboard

## Checkpoint v0.7.62 (2026-12-08)
Explore page restored, BTC Analysis moved to /btc-analysis

## Checkpoint v0.7.63 (2026-12-08)
42-chain expansion + pool_monitor aiohttp rewrite

## Checkpoint v0.7.64 (2026-12-03)
Bitcoin wallet detail page with stats, entity relations, chain badge, improved layout; AI Auto-Capture system with types, repository, migration, dashboard page, presets, server actions; 1844 Tamil translations

## Checkpoint v0.7.65 (2026-12-03)
All 4 upgrade tasks (121-124) complete. CI green: 957+233 tests pass.

## Checkpoint v0.7.66 (2026-12-03)
DeBank portfolio redesign

## Checkpoint v0.7.67 (2026-12-03)
DeBank everywhere

## Checkpoint v0.7.68 (2026-12-03)
multi-chain scan + in-place sections

## Checkpoint v0.7.69 (2026-12-03)
explore tabs + network filter

## Checkpoint v0.7.70 (2026-12-03)
token numbers one source

## Checkpoint v0.7.71 (2026-12-03)
token auto refresh on open

## Checkpoint v0.7.72 (2026-12-03)
app-wide soft navigation

## Checkpoint v0.7.73 (2026-12-09)
Pool analysis (shared pure logic with keccak-checked constants, server chain reads, UI on token and Explore pages). Not verified live.

## Checkpoint v0.7.74 (2026-12-09)
Group-aware pool analysis (PoolGroupAnalysis) using existing token groups. Not verified live.

## Checkpoint v0.7.75 (2026-12-09)
Fixes from first live screenshot of Pool analysis.
