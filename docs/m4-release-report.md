# M4 release report — v0.4.0 (AGENTS.md #12)

**Honest status:** the code, tests and docs for M4.1–M4.10 are complete, but **`npm run ci` and `npm run check:secrets` were not run by the author of this release step** (no `node_modules` / network in that environment). `node scripts/version.mjs check` passed. **M4.10d (live verification) was not run.** Run the checks below before tagging.

## Changed files in the final steps (M4.10b–g)
- Tests: `packages/shared/tests/m4-e2e.test.ts` (new)
- Docs: `docs/m4-acceptance-map.md` (new), `docs/discovery.md`, `docs/providers.md`, `docs/architecture.md`, `docs/limitations.md`, `docs/m4-release-report.md` (new), `README.md`, `ROADMAP.md`
- Version: `package.json` x3 and `package-lock.json` (0.4.0), `apps/web/src/lib/version.ts` (`MILESTONE = "M4"`, `SUB_MILESTONE = null`), `CHANGELOG.md`
- Comment only: `apps/web/src/lib/modules.ts`

## Summary
M4 adds autonomous candidate discovery: seed lists, internal sources, token scan, large holders and recurrence feed one idempotent ingestion pipeline; candidates are queued, investigated (`qual-1` preliminary screen, never a score), and reviewed in `/radar`, `/radar/candidates`, `/radar/history`, `/radar/settings`. Runs, budgets, retry, pause and the tick endpoint are enforced server-side.

## Tests
- Mock-provider end-to-end (`m4-e2e.test.ts`), acceptance map (`docs/m4-acceptance-map.md`: every acceptance, source and D1–D9 row has a named test), unit / PGlite tests from earlier steps.
- To run: `npm install && npm run ci && npm run check:secrets` (CI = version:check, lint, typecheck, test, build). `npm run version:check` passes (0.4.0 consistent).

## Known limitations
See `docs/limitations.md` (M4 section) and CHANGELOG "Known limitations". Key points: nothing verified live (Helius token-mint SWAP query / ordering / `sort-order=asc`, DAS `getTokenAccounts`, Supabase adapters and RPCs, migrations on a real project); parallel claim / reserve only proven sequentially; contract suite runs against Memory only; tick queue summary not stored on the run; Vercel Cron GET not supported.

## Deployment steps
1. Apply migrations in order: `0005_discovery_core`, `0006_discovery_queue`, `0007_discovery_runs`, `0008_qualification_rules`, `0009_m4_fixes`, `0010_m4_hardening` (note: **0008 exists** — the earlier plan listed 0005–0007). Forward-only; never edit an applied one.
2. Environment: `HELIUS_API_KEY`, `SMIA_DAILY_API_CAP` (default 500), `SMIA_CANDIDATE_MAX_PAGES` (1–10, default 2), `SMIA_AUTOMATION_SHARE` (10–100, default 70), `SMIA_CRON_SECRET` (>= 24 chars; endpoint is 404 until set).
3. `/api/health` -> `checks.database.status: ok`.
4. Scheduler (optional, off by default): GitHub Actions POST to `/api/discovery/tick` every ~30 min (snippet in `docs/discovery.md`); then switch automation on in `/radar`.
5. Do the M4.10d manual checklist (`docs/providers.md`) and update it.

## Roadmap status
M4: built, v0.4.0. M4.10b `[~]` (first CI result pending), M4.10d `[ ]` not run, M4.10g `[~]` (CI pending). M5 next.

## Definition of done (plan section 10)
- [~] M4.1–M4.10 acceptance: covered by tests; CI result pending locally.
- [x] Discovery -> queue -> history -> preliminary metrics runs by tick or manually (mock-proven).
- [x] No duplicate candidates; reason, evidence and status history exist.
- [x] Limits, budget, retry and pause are server-side (mock / PGlite-proven; live **unverified**).
- [x] No score is created; synthetic data does not mix with live.
- [~] Version 0.4.0, CHANGELOG, ROADMAP, docs updated; live-untested items are marked unverified.

## Update — v0.4.1 (review fixes)
`npm run ci` and `npm run check:secrets` were run on v0.4.0 (all green) and again on v0.4.1 (see CHANGELOG [0.4.1] for the fixes). Apply migration `0009_m4_fixes` after 0008. **M4.10d (live verification) is still not run.**

## Update — v0.4.2 (hardening)
Remaining review items fixed (see CHANGELOG [0.4.2]); apply migration `0010_m4_hardening` after 0009. `npm run ci` + `check:secrets` green. **M4.10d (live verification) is still not run** — it cannot be done without a live Helius key and Supabase project.
