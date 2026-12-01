# Architecture (M0–M4)

```
Browser ──> Next.js (App Router, server components + server actions)
              │  middleware: shared-password gate (interim)
              ├─ UI/actions depend only on  WalletRepository (packages/shared)
              │        ├─ MemoryWalletRepository  (demo/tests, synthetic seed)
              │        └─ SupabaseWalletRepository (service-role, server only)
              └─ /api/health  (liveness + DB check, public, no data)
Supabase Postgres: wallets, wallet_tags, wallet_scores, wallet_metrics_snapshots,
   discovery_events, discovery_sources, user_notes, known_entities, audit_log,
   view wallet_overview, function ingest_discovery()
```

Design rules enforced in code: provider/storage specifics stay behind interfaces; identity = chain + normalized address; ingestion never changes status; score/confidence/risk are separate columns; synthetic data is flagged at the record level.

Remaining tables from the roadmap (relationships, clusters, tokens, signals, jobs, alerts, provider usage…) are added by the milestone that needs them.

## M3 additions
`tracer.ts` (pure bounded traversal over a `TransferHistoryProvider`) → `trace-service.ts` (guards: cooldown, daily budget, exclusions; persistence; audit) → `WalletRepository` (`upsertRelationships`, `listRelationships`, known entities, trace runs, provider usage).
Tables (migration 0004): `wallet_relationships`, `relationship_evidence`, `trace_runs`, `provider_usage` (+ `add_provider_usage()`); `known_entities` from 0001 is now used. Edge aggregates and confidence are computed in one function (`finalizeEdge`) shared by the tracer and both repositories.

## M4.3 additions (discovery sources, provider cost 0)
- `seed-list.ts` (parse + read-only preview), `seed-import.ts` (confirmed import via `ingestCandidates`), `internal-sources.ts` (monitored-counterparties, funders, cluster-members stub; `runInternalSources` has no provider argument by design).
- `DiscoveryRepository.ensureSources/listSources` seed `discovery_sources` from adapter code (non-destructive).
- `/radar` page + server actions in `apps/web/src/app/radar/`.

## M4.7 additions (investigation worker)
`packages/shared/src/investigation.ts` sits after the queue: `processQueue` -> `claimCandidates(limit 1)` -> `processCandidate` -> (`refreshWalletHistory` | fresh stored snapshot) -> `evaluateQualification` (pure, `qual-1`) -> `transitionCandidate` (`qualified` / `rejected` / `archived`) or `scheduleCandidateRetry` / `deferCandidate`. It depends only on the `WalletRepository`, `DiscoveryRepository` and `TradeHistoryProvider` interfaces, writes no scores and spends API calls only through the daily budget (`provider_usage`).

## M4.4 additions (token scan & discovery targets)
- `TokenActivityProvider` (`providers.ts` -> `HeliusProvider.fetchTokenSwapHistory`), `normalizeTokenBuyers` + `extractTokenScanCandidates` + `scanToken` (`packages/shared/src/token-scan.ts`).
- `DiscoveryRepository` adds `discovery_targets` CRUD (`upsertTarget`, `getTarget`, `findTarget`, `listTargets`, `setTargetEnabled`, `markTargetScanned`, `deleteTarget`) with `validateDiscoveryTargetMint` (SOL/USDC/USDT ignore-list).
- `scripts/probe-helius.mjs` and `docs/providers.md` track unverified provider assumptions.

## M4 discovery architecture (summary)

**D9 — separate repository.** Discovery storage lives behind `DiscoveryRepository` (`packages/shared/src/discovery-repository.ts`), implemented by `MemoryDiscoveryRepository` (demo / tests) and the Supabase adapter (`apps/web/src/lib/supabase-discovery-repository.ts`, `getDiscoveryRepository()`), so `WalletRepository` does not grow. Candidate status is separate from wallet status (D2); the Wallet Database reads it through `wallet_overview.candidate_status` (D8 hides `rejected` by default).

**Flow.** Sources (seed lists, monitored counterparties, funders, token scan, large holders, recurrence) -> `RawCandidate` (evidence required) -> `ingestCandidates` (normalise, known-entity / hub / isolation / cap checks, one wallet + one candidate per address, provenance merged; failures go to `discovery_rejections`) -> `computePriority` (processing order only, D6) -> `new -> queued` -> `processQueue` -> `processCandidate` (stored snapshot or `refreshWalletHistory`) -> `evaluateQualification` (`qual-1`, rules saved in `discovery_settings.qualification`, migration 0008) -> `qualified` / `rejected` / `archived`, or retry / defer.

**Queue and leases.** `claim_candidates` hands out one candidate at a time (highest priority first, `queued -> investigating` with a lease, 600 s); `release_expired_leases` returns stale claims to the queue. Retry backoff is 5 min -> 30 min -> 2 h, then `rejected` + `retry_exhausted` (D5).

**Budget leases.** Every provider call is paid from the daily cap through `reserve_provider_usage` (atomic) via `leaseBudget` / `reserveBudget`: a run reserves up to its per-run cap, services see "used = granted - left", and the unused part is handed back. Automation (tick) is limited to `SMIA_AUTOMATION_SHARE` of the cap and tracked on a second usage row (`<provider>:automation`).

**Runs and tick.** `runDiscovery` (one run at a time: partial unique index + 15 min stale lock) records per-source stats, API calls, errors and partial reasons in `discovery_runs` (migration 0007). `POST /api/discovery/tick` (`apps/web/src/app/api/discovery/tick/route.ts`, `lib/tick.ts`) runs `runTick`: automation enabled AND not paused -> `runDiscovery` -> time-boxed `processQueue`. Pause is checked before every source and every claim. Source and qualification settings changes are audited (`audit_log`).

**UI.** `/radar` (hub, automation, seed form, token targets, investigate queue), `/radar/candidates` (review + row actions), `/radar/history` (runs, rejections, config changes), `/radar/settings` (sources, limits, qual-1). Server actions live in `apps/web/src/app/radar/actions.ts` and always act as `user`; restore and re-evaluate are user-only transitions.

Migrations 0005–0010 are forward-only; see `docs/discovery.md` for the order and defaults.
