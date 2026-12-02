# Scheduler, jobs and settings (SMR-M14)

## Deploy
1. Apply migration `0028_settings_and_jobs.sql`.
2. Set `SMIA_CRON_SECRET` (24+ characters) on the server.
3. Schedule `POST /api/jobs/tick` every 5 minutes with header `x-smia-cron-secret`. Example: `deploy/scheduler.example.yml`.
4. Open `/queue` and press **Start scheduler**. Monitoring (`/activity`) and discovery automation (Radar page) keep their own pause switches and both must be on for those two jobs to do anything.

The older tick endpoints (discovery, monitor, campaigns, signals) still work. Do not schedule them together with the jobs tick:
the scheduler's pause, quotas and lock do not cover them.

## Jobs (one at a time; longest overdue first, ties in this order)
| Job | Default interval | Daily call quota | Bound per run |
|---|---|---|---|
| monitoring | 5 min | 300 | monitoring settings |
| signals | 5 min | none | stored events only |
| token_discovery | 60 min | none | DexScreener limit |
| token_screening | 30 min | 90 | 5 tokens not screened for 24 h |
| extraction | 15 min | 150 | one token, 10 pages unless configured |
| discovery | 60 min | 150 | existing tick limits |
| campaigns | 15 min | 100 | one paused campaign step |
| reevaluation | 6 h | none | 25 least recently scored monitored wallets |
| tracing | 2 h | 60 | one wallet, 20 calls, not traced for 7 days |
| clusters | 24 h | none | existing rebuild limits |

## Behaviour
- Starts **paused**. A tick starts no new job after about 25 seconds and ends within about 55.
- Failure: retry after 5, 10, 20 ... minutes (max 24 h); suspended after the configured number of failures until resumed.
- A job still running at 55 s from the start of the tick is recorded as failed. It cannot be killed, so the 5-minute lock is kept until it expires.
- The quota is checked before a run starts. Usage is the change in the day's Helius counter during the run.
- "Run now" ignores pause, schedule, maintenance window and suspension, but never the quota or the budget. It draws from the automation share.
- `job_runs` is not pruned automatically.

## Settings (`/settings`)
Only overrides are stored (`app_settings`); a blank field falls back to the environment or code default.
`app_settings_history` is append-only. Secrets are environment variables only and are never shown.
If the settings table is missing, defaults apply; any other read error stops the action, so a lower budget is never silently ignored.

## Provider budget
Helius requests for on-chain token metadata and token risk checks are now reserved from the daily budget (2 calls each),
and automated extraction and tracing are limited to the automation share. Cached metadata answers are counted too.
