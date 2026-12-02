# Operator runbook (SMR-M18)

Audience: the person running the app day to day, without developer help. Everything below only
uses features that exist in this repository. Nothing here has been verified against live
Helius / DexScreener / Supabase (see `limitations.md`) — run the smoke test at the end after every deploy.

## 1. What runs where
| Part | Where | Notes |
|---|---|---|
| Web app + API routes | Vercel / Cloudflare Pages (Git integration) | GitHub Pages cannot run it. |
| Database | Supabase (one project per environment) | Migrations in `supabase/migrations`, applied by `.github/workflows/deploy.yml`. |
| "Worker" | **Scheduled HTTP calls**, not a long-running process | Serverless hosts have no persistent worker. An external scheduler (host cron, GitHub Actions `schedule`, cron-job.org) calls the endpoints below. |

### Scheduled endpoints (all `POST`, header `x-smia-cron-secret: <SMIA_CRON_SECRET>`)
| Endpoint | Purpose |
|---|---|
| `/api/jobs/tick` | The scheduler: runs due jobs (see `scheduler.md`). Schedule this one only. |
| `/api/discovery/tick` | One discovery/queue tick, budget-capped. |
| `/api/tokens/discover` | Automatic token intake (DexScreener profiles). |
| `/api/wallets/reevaluate` | Scheduled score-v2 + lifecycle re-evaluation of monitored wallets. |

If `SMIA_CRON_SECRET` is unset the endpoints answer 404 (disabled); wrong/missing secret → 401.
**Restart strategy:** ticks are idempotent and resumable at the queue level — if a call fails or the host restarts,
the next scheduled call simply continues. There is no in-process state to lose.

## 2. Secrets
- Set them only in the host dashboard (and GitHub Environment secrets for migrations). Never commit them.
- Server-only variables are listed in `.env.example`; none may start with `NEXT_PUBLIC_`.
- `npm run check:secrets` (part of `npm run ci`) fails the build if a secret reaches the client bundle.
- Rotate: change the value in the host dashboard → redeploy → update the scheduler's header value.
- `SMIA_ACCESS_PASSWORD` (≥ 8 chars) is required when a database is connected outside development; without it the app returns 503.

## 3. Daily operations (no developer needed)
| Task | How |
|---|---|
| Pause / resume automation | `/radar` → pause control. Automation is OFF until enabled there. |
| Adjust budget | Lower/raise `SMIA_DAILY_API_CAP` (hard cap per UTC day) and `SMIA_AUTOMATION_SHARE` (10–100 %, default 70) in the host dashboard; redeploy. Per-run settings are on `/radar/settings`. |
| Add a token manually | `/tokens` → Add Token/Contract (chain + mint address). Never creates a wallet. |
| Inspect a wallet | `/wallets` → open the wallet: trade history, score v2, lifecycle panel, relationships. |
| Override a wallet state | Wallet page → lifecycle panel (needs a note of ≥ 10 characters; recorded in history). |
| Re-evaluate a wallet | Wallet page → Re-evaluate. |
| Export wallets | `/api/wallets/export` (CSV). |
| Check health | `GET /api/health` → `status: "ok"`, `checks.database.status: "ok"`, provider status. |

## 4. Troubleshooting
| Symptom | Likely cause / action |
|---|---|
| Site shows an *old* version | The latest build failed and the host kept the last good deployment. Open the host's build log; run `npm ci && npm run ci` locally. |
| 503 on every page | `SMIA_ACCESS_PASSWORD` missing while a database is connected, or `SUPABASE_*` invalid. |
| Tick returns 404 | `SMIA_CRON_SECRET` not set. 401 → header value differs. |
| Nothing is discovered | Automation off on `/radar`, daily cap reached (`provider_usage`), provider set to `none`, or provider failure (see `/api/health`). |
| Provider errors / empty data | Provider failures are surfaced, not fatal. Check the key (`HELIUS_API_KEY`), the daily cap and provider rate limits; run `node scripts/probe-helius.mjs` with your own key. |
| Migration failed in CI | Fix forward with a **new** migration; never edit an applied one. If `0014` failed earlier, re-run it, then `0015`–`0017`. |
| Demo data visible | `SMIA_DEMO_MODE=true` or no database configured. Demo data is labelled synthetic and must never be mixed with a live database. |

## 5. Rollback
1. Web: redeploy the previous build from the host's deployment list.
2. Database: migrations are forward-only. Write a corrective migration; for data loss restore a backup (`backup-restore.md`).
3. Confirm with the smoke test below.

## 6. Post-deploy smoke test
1. `GET /api/health` is `ok`.
2. Log in (access password) and open `/`, `/tokens`, `/wallets`, `/radar`.
3. Add a test token manually; confirm it appears in `/tokens`.
4. Call each scheduled endpoint once with the secret; expect 200 (`{ "ok": true }`).
5. Wrong secret → 401.
