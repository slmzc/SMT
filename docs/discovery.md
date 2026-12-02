# Discovery (M4)

Status: complete for M4 (v0.4.0 candidate). Everything below is what the code does. **What has only run against mock
providers is listed as unverified in [`providers.md`](providers.md)** — M4.10d (live verification) has not been run yet.

Discovery finds wallets worth looking at. It never scores a wallet and never says "smart money": a candidate that passes
the screen is only **"Preliminary screen passed — not a score (M5)"**.

## 1. Sources

| Source | What it offers | API calls | Default cadence | Status |
|---|---|---|---|---|
| Manual seed lists (`seed:<slug>`) | Addresses the user pasted (<= 200 per list). Evidence = the user's list ("user-supplied, not observed on-chain") | 0 | on demand | implemented |
| Monitored counterparties | Observed transfer counterparties of monitored / watchlisted wallets (>= 3 evidence records, confidence >= 0.4) | 0 | 60 min | implemented (stored data only) |
| Funders | Earliest observed funder of a monitored wallet ("funding is not control") | 0 | 60 min | implemented (stored data only) |
| Cluster members | Not available until M6 (clusters). Registered, disabled, never produces anything | 0 | — | unavailable |
| Early buyers · launch participants · top traders | One token swap fetch per run feeds all three. Early buyers need the launch to be reached, otherwise the label is "Earliest observed (launch not reached)" | <= 10 pages per run (shared by all targets) | 6 h | implemented; **live behaviour unverified** |
| Large holders | Top holders of a target token (known entities and infrastructure wallets filtered out) | 1–2 per mint, <= 5 per run | 24 h | implemented; **DAS endpoint unverified** |
| Recurrence | Wallets seen on >= 2 **distinct** mints in stored early / launch / top-trader events. The same token twice is not recurrence | 0 | 60 min | implemented (M4.10a) |

Discovery = repetition and evidence only. Profitability is never a discovery reason; any profit figure is a preliminary,
**Estimated** metric on the wallet. Inference edges (`shared_counterparty`, `shared_token`) are never a source (D7).

## 2. Assumptions

- Token and holder sources rely on provider behaviour that is fixture-tested only (see `providers.md`, "Unverified").
- Seed addresses are validated per chain; invalid, duplicate and known-entity lines are never guessed or imported.
- A discovery without traceable evidence (signature / mint / time) is rejected and logged; seed lists are exempt.
- Synthetic and live data never mix: a demo database refuses live addresses and a live database refuses synthetic ones.
- Qualification rules are the saved `qual-1` values (defaults below); a rule change applies to the next processing run and
  never re-evaluates old decisions.

## 3. State machine (candidate status, separate from wallet status — D2)

Statuses: `new`, `queued`, `investigating`, `qualified`, `rejected`, `archived`.

| From | Allowed to |
|---|---|
| new | queued, rejected, archived |
| queued | investigating, rejected, archived |
| investigating | qualified, rejected, queued (retry / lease release), archived |
| qualified | archived, investigating (user re-evaluation only) |
| rejected | queued (requeue), archived |
| archived | new (restore, user only) |

Every transition writes one `candidate_status_history` row. A rejection needs a reason code. Ingestion creates `new` and
enqueues straight to `queued` with a processing priority (an order, **not a score** — D6). Rejections before a wallet exists
go to `discovery_rejections` (D3). Retries exhausted end as `rejected` + `retry_exhausted` and are shown separately (D5).

`qualified` = preliminary screen passed only (D4). `qual-1` defaults: **>= 10 swaps, >= 3 distinct tokens, >= 3 active
days**, editable in `/radar/settings` within hard maxima (1000 / 100 / 365). Partial history that fails the thresholds is
`insufficient_observed_data` — "not enough observed data", never "weak wallet".

## 4. Defaults

| Setting | Default |
|---|---|
| Candidate cap (new + queued) | 200 (hard max 1000) |
| New candidates per run per source | 50 (hard max 200) |
| API calls per run: token scan / holders / internal | 10 / 5 / 0 |
| Automation share of the daily cap | 70 % (`SMIA_AUTOMATION_SHARE`, 10–100) |
| Daily API cap | 500 (`SMIA_DAILY_API_CAP`) |
| History pages per candidate | 2 (`SMIA_CANDIDATE_MAX_PAGES`, 1–10) |
| Processing per tick | 5 candidates, 25 s |
| Retry / backoff | 3 attempts: 5 min -> 30 min -> 2 h, then `retry_exhausted` |
| Qualification (qual-1) | >= 10 swaps, >= 3 distinct tokens, >= 3 active days |
| Rejected re-discovery | after 30 days AND a new distinct source |

## 5. Cost model (upper bounds, provider calls)

- Seed lists, monitored counterparties, funders, recurrence: **0 calls**.
- Token scan: <= 10 pages per run in total (the cap is shared by all due targets and by the three token sources), at most
  one run per 6 h -> **<= 40 calls/day** at the defaults.
- Large holders: 1–2 calls per mint, <= 5 per run, once per 24 h -> **<= 5 calls/day**.
- Investigation: <= `SMIA_CANDIDATE_MAX_PAGES` (2) pages per candidate, <= 5 candidates per tick -> **<= 10 calls per
  tick**. A stored snapshot younger than 6 h is reused with 0 calls.
- Daily ceiling: `SMIA_DAILY_API_CAP x SMIA_AUTOMATION_SHARE / 100` for the tick (350 at the defaults); the rest of the cap
  is left for manual use. To estimate your own number: `40 + 5 + (ticks per day x 10)`, then compare with that ceiling.
  Reservations are atomic (`reserve_provider_usage`), so parallel runs cannot exceed the cap (mock-tested; live parallel
  check = M4.10d, not run).

## 6. Running it

- `runDiscovery` — manual (Radar "Run discovery now") or from the tick.
- `POST /api/discovery/tick` — **(automation enabled AND not paused)** -> `runDiscovery` -> time-boxed `processQueue`.
- Nothing is scheduled by the repo. Automation is **off** until a user switches it on in `/radar`; the endpoint answers
  **404** until `SMIA_CRON_SECRET` (>= 24 characters) is set.
- **Pause** (`discovery_settings.paused_at`) is checked before each source and each claim: while paused or disabled the tick
  makes **zero** provider calls.
- Failure handling: one failing source does not stop the others (run `partial`, error on the run); a provider 401/403
  aborts the run and the queue step; a rate limit or exhausted budget stops that source and shows as a partial reason.
- Known gap: the tick's queue summary is not stored on the `discovery_runs` record (see `limitations.md`).

## 7. Tick endpoint and scheduling

```
curl -X POST https://<your-app>/api/discovery/tick -H "x-smia-cron-secret: $SMIA_CRON_SECRET"
```
`404` secret not configured · `401` missing/wrong secret · `200 {"ok":true,"status":"ran|disabled|paused|busy"}` (no data).

**Recommended scheduler: GitHub Actions** (commented out on purpose; add repository secrets `SMIA_APP_URL` and
`SMIA_CRON_SECRET`, then save as `.github/workflows/discovery-tick.yml`):
```yaml
# name: discovery-tick
# on:
#   schedule: [{ cron: "*/30 * * * *" }]
# jobs:
#   tick:
#     runs-on: ubuntu-latest
#     steps:
#       - run: curl -fsS -X POST "${{ secrets.SMIA_APP_URL }}/api/discovery/tick" -H "x-smia-cron-secret: ${{ secrets.SMIA_CRON_SECRET }}"
```
**Vercel Cron limit:** Vercel Cron sends **GET** requests, which this endpoint does not accept. Using it would need a small
GET wrapper route; that wrapper is **not shipped and untested**, so GitHub Actions (or any scheduler that can POST) is the
recommended path.

## 8. Enable / pause

`/radar` -> Automation panel: **Enable** (needs a user action; audited), **Pause** (emergency stop, audited), **Resume**.
Per-source enable, cadence and limits live in `/radar/settings` (zod bounds enforced in the UI and on the server; every
change is written to `audit_log`).

## 9. Deploy order

Migrations are forward-only and applied in order: `0005_discovery_core`, `0006_discovery_queue`, `0007_discovery_runs`,
`0008_qualification_rules`, `0009_m4_fixes`, `0010_m4_hardening`. Do not edit an applied migration.

## Early-buyer observations (SMR-M5)

Queue extraction stores one `token_early_buyers` row per (token, wallet): first buy time, signature, amounts, a **calculated price per token** (quote ÷ token amount of that swap, in the stored quote kind; not a market quote; null when unpriced), DEX source, provider and whether launch was reached. Bounds: `SMR_EARLY_BUYER_TOP_N` (default 20) and `SMR_EARLY_BUYER_WINDOW_MINUTES` (default 0 = no window). Known programs/pools/routers/exchanges from the entity registry are stored with a tag and excluded from ranking; `high_frequency` is a heuristic tag computed per run. Re-running is idempotent and keeps the earliest observed buy. Observations are evidence, not scores. Unverified against live Helius/Supabase.

### Resumable extraction (SMR-M5)

History is fetched newest-first (Helius `before` paging). When a run stops before the start of history (per-run page cap, 429, network error) the cursor of the next older page is saved in `token_extraction_progress` and the next "Extract next" continues from it:

| Status | Meaning |
|---|---|
| `in_progress` | older history remains; cursor saved; continued automatically (queue first, then the least recently updated in-progress extraction) |
| `complete` | the provider confirmed the start of history: launch reached, rows are "early buyers" |
| `capped` | stopped for good without reaching launch (total page limit `SMR_EXTRACTION_MAX_PAGES_TOTAL`, default 30, or no cursor from the provider): rows stay "earliest observed (launch not reached)" |
| `failed` | `SMR_EXTRACTION_MAX_FAILURES` (default 3) runs in a row fetched nothing; parked until an operator re-queues the token |

Each run re-ranks all stored buyers chronologically and re-applies top-N / window to the combined set (older pages found later can displace newer buyers); rows outside the bounds are removed and counted in the log. A budget/cooldown refusal makes no provider call and does not count as a failed run. Re-queueing a token whose extraction is `complete`, `capped` or `failed` starts again from the newest transaction. Limits: cursor paging is fixture-tested only; the `high_frequency` heuristic sees one run's batch at a time.
