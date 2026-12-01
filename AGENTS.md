# Instructions for coding agents / contributors

1. Read `README.md`, `ROADMAP.md`, `docs/architecture.md` first.
2. Implement **one milestone at a time**; do not skip acceptance criteria. Do not declare a milestone complete if tests fail.
3. Do not change or delete working features without reason.
4. DB changes = new versioned migration in `supabase/migrations/` (never edit an applied one) + a test.
5. Scoring, PnL, relationship and cluster logic require automated tests.
6. Demo/synthetic data must be labelled in the UI and in fixtures (`isSynthetic`). Never mix it into a live database.
7. Document provider assumptions, rate limits, missing fields and limitations.
8. Never create, request, store or log private keys / seed phrases / secrets. Secrets are server-only env vars, never `NEXT_PUBLIC_*`.
9. Never present inference as fact. Label: observed / calculated / estimated / inference / synthetic (`EvidenceBadge`).
10. Score, confidence and risk are always separate. No tier is "guaranteed profitable".
11. Integrate through a provider abstraction; no provider-specific logic in the UI.
12. At the end of a milestone report: changed files, summary, tests, known limitations, deployment steps, roadmap status.
13. Versioning: `0.<milestone>.<patch>`. On every milestone/fix change the version with `node scripts/version.mjs set X.Y.Z`, add a CHANGELOG entry and update `MILESTONE` in `apps/web/src/lib/version.ts` (see `docs/VERSIONING.md`). `npm run ci` fails if they disagree.
