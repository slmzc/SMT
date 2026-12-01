# Roadmap status

> A second spec, *SMR 2.0 (M0–M18)*, now exists. Its numbering differs from this file. The mapping, gaps and next steps are in **`SMR_PROGRESS.md`**.

Source of truth for scope: *SMIA Complete WebApp Roadmap v1.0* (M0–M14). Implement **one milestone at a time**; a milestone is complete only when its acceptance criteria pass.

## M0 — Foundation ✅
- [x] Build, lint and tests pass (`npm run ci`)
- [~] GitHub push → deployment: workflows provided (`.github/workflows`); needs a repo + hosting connection (see `docs/deployment.md`)
- [x] Private keys not in client bundle (`npm run check:secrets`, run in CI with dummy secrets)
- [~] Database health check: `/api/health` implemented; live DB path not yet exercised (no credentials)
- [x] Desktop and mobile layout render (verified in Chromium at 1360px and 390px, no horizontal overflow)

## M1 — Permanent Wallet Database ✅
- [x] One canonical record per chain/address
- [x] Provenance merges across sources
- [x] Score and metrics history stored
- [x] Search / filter / sort / paginate
- [x] Archive/exclude never auto-reactivates

## M2 — Deep Wallet Investigator 🟡 built, awaiting live verification
- [x] Calculated metrics reproducible (pure FIFO analytics, 14 fixture tests)
- [x] Missing history never shown as definitive: win rate withheld under 10 results; partial-history banner; unmatched sells excluded & counted
- [x] Estimated metrics labelled (Observed / Estimated / Calculated badges)
- [x] Every trade carries its source transaction signature (linked to Solscan)
- [~] Mobile usable: panel is responsive; verified at desktop width in Chromium (re-check on phone)
- [ ] **Helius adapter verified against the live API** — written to the documented response shape and tested with mocked responses only. First real refresh may show swaps as "unparsed" if the shape differs; that is surfaced in coverage, not hidden.
- Not in M2 (by design): unrealized PnL (needs prices, M7), funding/counterparty summary (M3), scoring (M5).

## M3 — Transaction, Funding & Relationship Trace Engine 🟡 built (v0.3.0), awaiting live verification
- [x] Every edge has traceable transaction evidence (signature, time, asset, amount, direction); edges without evidence are rejected in code and by SQL
- [x] A transfer is never shown as proof of common ownership (per-edge caveat, observed vs inference labels, confidence = evidence strength only)
- [x] Cycles and repeated scans controlled (a wallet is fetched once per run, 5-min per-wallet cooldown, idempotent evidence)
- [x] Hop depth (default 2, max 3 only when explicitly enabled), wallet cap, branch cap, per-run and daily API caps enforced server-side
- [x] Provider failure / rate limit / partial history shown (trace status, coverage list, "earliest observed" vs "first" funding)
- [x] Known-entity registry (built-in public programs + audited user entries), hub suppression, dust/frequency/time-window filters
- [x] Relationship Explorer page, per-wallet evidence panel, trace-run audit log, graph data model (`buildGraph`; visual graph = M6)
- [ ] **Helius TRANSFER adapter verified against the live API** — mocked responses only, like M2
- Not in M3 (by design): clusters (M6), candidate discovery (M4), scoring (M5).

## M4 — Autonomous Candidate Discovery Engine 🟡 built (v0.4.2); live verification not run
- [x] M4.1: Candidate data model, schema & state machine
- [x] M4.2: Normalization, eligibility & ingestion core
- [x] M4.3: Seed lists & internal-data sources
- [x] M4.4: Token scan (early buyers, launch participants, top traders)
  - [~] **Helius token-mint SWAP endpoint verified against live API** — assumed but unverified (see `docs/providers.md`). First real scan may show swaps as "unparsed" if the response shape differs; that is surfaced in the UI, not hidden.
- [x] M4.5: Large holders & cross-token recurrence
  - [~] **Helius DAS `getTokenAccounts` verified against live API** — assumed but unverified.
- [x] M4.6: Prioritization & queue mechanics (`0006_discovery_queue.sql`, `computePriority`, `claim_candidates`, `release_expired_leases`)
- [x] M4.7: Investigation worker — history → preliminary metrics → qualification `qual-1` (`processCandidate`, `processQueue`, `/radar` "Investigate queue now")
- [x] M4.8: Runs, cadence, budgets & tick endpoint (`0007_discovery_runs.sql`, `runDiscovery`, `runTick`, `reserve_provider_usage`, `POST /api/discovery/tick`, pause)
- [x] M4.9: Radar UI, discovery history & configuration (9a–9j: candidate list + actions, metrics / coverage, evidence + status history, Wallet Database filter + D8, history page, sources & qual-1 settings, hub)
- [x] M4.10a: Recurrence source runs in `runDiscovery`
- [~] M4.10b: End-to-end test (`m4-e2e.test.ts`) — written; its first `npm run ci` result is not recorded here yet
- [x] M4.10c: Acceptance map (`docs/m4-acceptance-map.md`)
- [ ] M4.10d: **Live verification (Helius, Supabase 0005–0008, parallel claim / reserve, tick auth) — not run; every item stays unverified**
- [x] M4.10e / M4.10f: Documentation (`docs/discovery.md`, `docs/providers.md`, `docs/architecture.md`, `docs/limitations.md`)
- [~] M4.10g: Release v0.4.0 + review fixes v0.4.2 — version / CHANGELOG / report done; `npm run ci` run and green (v0.4.1)

Defaults to carry forward (Appendix A): conservative candidate cap, user-set daily API hard cap (`SMIA_DAILY_API_CAP`), cluster = candidate until sufficient evidence.

## M5 — Wallet Scoring & Classification 🟡 in progress (released version still v0.4.2)
- [x] M5a: Scoring configuration `score-1` (`scoring-config.ts`: weights 20/15/15/15/10/10/10/5, penalty caps, tier thresholds S/A/B/C, zod bounds, `classifyTier`)
- [ ] M5b–M5d: components · [ ] M5e: penalties · [ ] M5f: confidence · [ ] M5g: `scoreWallet()` · [ ] M5h: migration 0011 + repos · [ ] M5i–M5j: UI · [ ] M5k: docs + release v0.5.0
- Note: the next free migration number is **0011** (0010 exists), not 0009 as the step roadmap says.
