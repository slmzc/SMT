# M4 acceptance map (M4.10c)

Every M4 acceptance criterion and source row -> the passing test that proves it. File paths are relative to
`packages/shared/tests/` (S) or `apps/web/tests/` (W). Test names are copied from the `it("...")` titles.
`m4-e2e.test.ts` (M4.10b) walks the whole pipeline once: seed + token scan -> queue -> process -> second run adds nothing.

## 1. Roadmap acceptance

| # | Criterion | Tests |
| --- | --- | --- |
| 1 | A candidate never duplicates; it joins the canonical wallet | S `repository.test.ts` "creates one canonical wallet per chain+address"; S `discovery-ingest.test.ts` "the same address from several sources/events -> ONE wallet, ONE candidate, provenance merged"; S `seed-list.test.ts` "the same address in two lists: one wallet, one candidate, provenance from both lists"; S `m4-e2e.test.ts` "seed + token scan -> queue -> process -> qualified / rejected -> second run adds nothing" |
| 2 | Every candidate has a discovery reason (+ evidence) | S `discovery-ingest.test.ts` "creates one wallet + one candidate per new address, with reason code and evidence stored" and "a discovery without evidence is rejected and logged; a seed list is exempt"; W `provenance-view.test.ts`, W `candidate-view.test.ts` (UI shows reason / source / evidence) |
| 3 | Provider / source limits are respected | S `discovery-run.test.ts` "per-source API cap is enforced: the token scan never asks for more pages than maxApiCallsPerRun", "a manual run never uses the automation share; a tick run does"; S `discovery-run.test.ts` budget group "automation never exceeds the TOTAL cap even when manual already used most of it, ..."; S `large-holders.test.ts` "enforces daily API cap and records usage"; S `source-config.test.ts` "zero-call sources cannot be given a provider budget; holders are capped at 20" |
| 4 | Failures follow the retry policy | S `priority-queue.test.ts` "scheduleRetry follows 5m -> 30m -> 2h and returns null when exhausted"; S `investigation.test.ts` "network / 5xx: retry 5m -> 30m -> 2h, then rejected + retry_exhausted (separate code, D5)", "rate limit: the candidate is requeued with backoff and the batch STOPS ...", "401/403: run stops, the attempt is NOT counted ..."; S `discovery-run.test.ts` "one failing source does not stop the others, and the run record shows it" |
| 5 | Rejected candidates carry a rejection reason | S `discovery-contract.ts` (run by `discovery-repository.test.ts`) "rejected needs a reason code; the code and text are stored" and "D3: rejections before a wallet exists are logged with code and filterable; raw junk is truncated"; S `investigation.test.ts` "rejected: no_trade_history (complete, empty) and insufficient_activity (complete, below thresholds)"; W `history-view.test.ts` "accepts a pre-wallet code, drops anything else" |

## 2. Sources

| Source | Tests |
| --- | --- |
| Early buyers, launch participants, top traders | S `token-scan.test.ts` "extracts early buyers (K), launch participants (W) and separate SOL/USD top traders (N) from one dataset", "never labels 'early buyer' when launchReached is false"; S `discovery-run.test.ts` "a disabled source produces nothing even though its siblings share one fetch" |
| Large holders | S `large-holders.test.ts` "filters known entities and >=3-mint infra wallets, respects holdersN, and never claims 'profitable'", "refuses ignore-list mints (SOL/USDC/USDT) and non-solana chains with 0 API calls", "scanAndIngestHolders registers source and ingests candidates idempotently" |
| Repeated traders (recurrence) | S `recurrence.test.ts` "requires >= 2 DISTINCT mints; same mint twice is NOT recurrence", "counts only token-scan sources and evidence that carries a mint; never guesses"; S `discovery-run.test.ts` "a disabled recurrence source produces nothing; a paused run is refused". Discovery = repetition only; profitability stays a preliminary, estimated metric. |
| Monitored counterparties, funders | S `internal-sources.test.ts` "offers an observed transfer counterparty that meets the thresholds, with the first 3 signatures as evidence", "offers the observed funder of a monitored wallet with 'earliest observed' wording; funding is not control", "is idempotent: a second run creates no wallet, candidate or event" |
| Cluster members | S `discovery-run.test.ts` "cluster-members is registered but unavailable and never produces anything"; W `source-settings.test.ts` "cluster-members cannot be changed" |
| Manual seed lists, token-based discovery | S `seed-list.test.ts` "is idempotent: importing the same list again creates nothing", "live addresses never enter a demo database (isolation)"; S `m4-e2e.test.ts` (seed + token scan together) |

## 3. Design decisions D1-D9

| D | Decision | Test |
| --- | --- | --- |
| D1 | One candidate per wallet, idempotent | S `discovery-contract.ts` "D1: one candidate per wallet — a second create returns the same row and changes nothing"; S `sql-migrations.test.ts` "D1: create_candidate is idempotent per wallet and writes the creation history row once" |
| D2 | Candidate status is separate from wallet status | S `discovery-ingest.test.ts` "never writes scores or changes wallet status"; S `sql-migrations.test.ts` "wallet_overview exposes the candidate status of a wallet (null when it has none)" |
| D3 | Pre-wallet rejections are logged separately | S `discovery-contract.ts` "D3: rejections before a wallet exists ..."; S `sql-migrations.test.ts` "discovery_rejections stores pre-wallet rejections; discovery_targets is unique per (chain, mint)" |
| D4 | `qualified` is a preliminary screen, never a score; no "profitable" | S `investigation.test.ts` "qualified: ... NO score written", "never writes a score, whatever the outcome"; W `radar-hub.test.ts` "no UI source says 'profitable' or 'guaranteed'", "discovery reason texts built in shared never contain 'profitable'" |
| D5 | `retry_exhausted` is its own code and shown separately | S `investigation.test.ts` "network / 5xx: retry 5m -> 30m -> 2h, then rejected + retry_exhausted (separate code, D5)"; W `candidate-metrics.test.ts` "puts retry_exhausted first and groups the rest by size then code" |
| D6 | Priority is processing order only | W `candidate-view.test.ts` "priority is always labelled as processing order only"; S `priority-queue.test.ts` "is deterministic: identical input yields identical priority & components" |
| D7 | Inference edges are never a source | S `internal-sources.test.ts` "D7: inference edges (shared_counterparty / shared_token) are never a source, even with includeInference" |
| D8 | Rejected candidates are hidden from the default Wallet Database | S `repository.test.ts` "D8: the flag hides rejected candidates only; wallets without a candidate stay"; S `sql-migrations.test.ts` "D8 filter shape: ..." |
| D9 | Discovery storage behind its own `DiscoveryRepository` interface | S `discovery-contract.ts` (one contract suite) run by `discovery-repository.test.ts` against `MemoryDiscoveryRepository` |

## 4. Gaps found (not hidden)

- **D9 / Supabase adapter:** the shared contract suite runs only against `MemoryDiscoveryRepository`. The Supabase adapter is exercised through the PGlite SQL tests (`sql-migrations.test.ts`) for the migrations / RPCs, not through the same contract. Real Supabase behaviour is **unverified** until M4.10d; it belongs in `docs/limitations.md` (M4.10f).
- **Live provider behaviour** (Helius shapes, DAS holders, real usage caps) is only proven against mocks until M4.10d.
- No new test was needed for any acceptance or source row: each has at least one passing test above.
