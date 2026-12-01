# Deployment

## Environments
| Env | `SMIA_ENV` | Branch | Database |
|---|---|---|---|
| development | development | local | none (demo) or a dev Supabase project |
| staging | staging | `staging` | separate Supabase project |
| production | production | `main` | production Supabase project |

Use a **separate Supabase project per environment**. Never point staging at production data.

## Steps
1. Push the repo to GitHub. Add repo variables/secrets: `SUPABASE_PROJECT_REF` (var), `SUPABASE_ACCESS_TOKEN`, `SUPABASE_DB_PASSWORD` (secrets, per GitHub Environment).
2. Connect the repo to Vercel or Cloudflare Pages (root `apps/web`, build `npm run build` at repo root / `npm run build -w apps/web`). Set env vars from `.env.example` in the host's dashboard — **not** in the repo.
3. `deploy.yml` applies migrations with `supabase db push` on pushes to `main`/`staging`.
4. After deploy: `GET /api/health` → `status: "ok"`, `checks.database.status: "ok"`.

## Rollback
Redeploy the previous build from the host. Migrations are forward-only: write a new corrective migration; do not edit applied ones.

## Note on hosting
GitHub Pages alone cannot run SMIA (needs server code, secrets, DB, queues). Use GitHub for source/CI only.

## Operations
See `runbook.md` (scheduled endpoints, budgets, troubleshooting) and `backup-restore.md` (migrations, backups, restore).
