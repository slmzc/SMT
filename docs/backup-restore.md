# Backup, restore and migrations (SMR-M18)

## Migrations
- Files: `supabase/migrations/NNNN_name.sql`, applied in order. Next free number is in `SMR_PROGRESS.md`.
- Applied automatically on pushes to `main`/`staging` by `.github/workflows/deploy.yml` (`supabase db push`),
  using the secrets `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD` and the variable `SUPABASE_PROJECT_REF`.
- Manual: `supabase link --project-ref <ref>` then `supabase db push`.
- Never edit an applied migration. Add a new one and a test (`packages/shared/tests/sql-migrations.test.ts`).
- Test on **staging first** (separate Supabase project). Never point staging at production data.

## Backups
- Supabase hosted projects: use the dashboard's scheduled backups (plan-dependent) — confirm they are enabled and how long they are kept.
- Independent logical backup (recommended before every migration batch and weekly):
  ```bash
  supabase db dump --linked -f backup-$(date +%F).sql          # schema + data
  supabase db dump --linked --data-only -f data-$(date +%F).sql
  ```
  Store the files outside the repository and outside the Supabase project; they contain wallet and research data.
  Never commit them.
- Wallet CSV (`/api/wallets/export`) is a convenience export, **not** a backup.

## Restore
1. Create a fresh Supabase project (or a clean staging one). Do not restore over production without a second copy.
2. Apply the dump: `psql "$DATABASE_URL" -f backup-YYYY-MM-DD.sql`.
3. Point a staging deployment at it, run the smoke test in `runbook.md`, compare row counts of `wallets`, `tokens`, `token_early_buyers`.
4. Only then switch production's `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY` and redeploy.
5. Re-check that migrations are at the same level (`supabase migration list`).

## Retention
- Provider usage, history and lifecycle tables grow over time. Decide a retention period and prune old `provider_usage` rows
  with a reviewed SQL statement; do **not** delete `wallet_lifecycle_history` (append-only audit trail).
- Rehearse a restore on staging at least once before relying on backups. Not rehearsed yet in this repository.
