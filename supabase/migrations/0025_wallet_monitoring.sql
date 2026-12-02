-- SMR-M12 — live activity monitoring of Qualified / Elite wallets (polling; research and alerting input only, NO trade execution).
-- * wallet_monitor_control: one row. `paused` defaults to TRUE so a fresh deployment never spends provider calls unasked.
-- * wallet_monitor_state: per-wallet poll state (watermark, backoff, failures, suspension, mute, gaps). Provider outages and gaps stay visible here.
-- * wallet_activity_events: observed buys/sells, UNIQUE per (wallet, signature, token, side) so a repeated poll never duplicates an event.
--   block_time = when the swap happened; detected_at = when monitoring saw it (the polling delay is the difference).
-- * wallet_monitor_runs: one row per run (counts, calls used, why it stopped). The app keeps the newest 200.

create table if not exists wallet_monitor_control (
  id         smallint primary key default 1 check (id = 1),
  paused     boolean not null default true,
  note       text check (note is null or length(note) <= 500),
  updated_at timestamptz not null default now()
);
insert into wallet_monitor_control (id, paused) values (1, true) on conflict (id) do nothing;

create table if not exists wallet_monitor_state (
  wallet_id            uuid primary key references wallets(id) on delete cascade,
  tier                 text not null check (tier in ('priority','standard','low')),
  -- monitoring starts at enrolled_at: older swaps are history, never "live activity"
  enrolled_at          timestamptz not null,
  watermark_at         timestamptz not null,
  last_polled_at       timestamptz,
  last_success_at      timestamptz,
  last_event_at        timestamptz,
  consecutive_failures integer not null default 0 check (consecutive_failures >= 0),
  last_error           text check (last_error is null or length(last_error) <= 500),
  next_poll_at         timestamptz,
  suspended            boolean not null default false,
  muted                boolean not null default false,
  gap_count            integer not null default 0 check (gap_count >= 0),
  last_gap_at          timestamptz,
  updated_at           timestamptz not null default now(),
  check (watermark_at >= enrolled_at)
);
create index if not exists wallet_monitor_state_polled_idx on wallet_monitor_state (last_polled_at);
create index if not exists wallet_monitor_state_problem_idx on wallet_monitor_state (wallet_id) where suspended or consecutive_failures > 0;

create table if not exists wallet_activity_events (
  id             uuid primary key default gen_random_uuid(),
  wallet_id      uuid not null references wallets(id) on delete cascade,
  chain          text not null default 'solana' check (chain = 'solana'),
  wallet_address text not null check (length(wallet_address) between 20 and 100),
  signature      text not null check (length(signature) > 0),
  token_mint     text not null check (length(token_mint) > 0),
  side           text not null check (side in ('buy','sell')),
  block_time     timestamptz not null,
  token_amount   numeric not null check (token_amount > 0),
  quote_mint     text not null,
  quote_amount   numeric not null check (quote_amount >= 0),
  quote_kind     text not null check (quote_kind in ('SOL','USD','OTHER')),
  source         text not null,
  tier           text not null check (tier in ('priority','standard','low')),
  detected_at    timestamptz not null default now(),
  constraint wallet_activity_events_dedupe unique (wallet_id, signature, token_mint, side)
);
create index if not exists wallet_activity_events_time_idx   on wallet_activity_events (block_time desc);
create index if not exists wallet_activity_events_wallet_idx on wallet_activity_events (wallet_id, block_time desc);
create index if not exists wallet_activity_events_token_idx  on wallet_activity_events (token_mint, block_time desc);

create table if not exists wallet_monitor_runs (
  id               uuid primary key default gen_random_uuid(),
  trigger          text not null check (trigger in ('tick','manual')),
  status           text not null default 'running' check (status in ('running','ok','idle','partial','budget_exhausted','rate_limited','error')),
  started_at       timestamptz not null default now(),
  finished_at      timestamptz,
  wallets_due      integer not null default 0 check (wallets_due >= 0),
  wallets_polled   integer not null default 0 check (wallets_polled >= 0),
  wallets_enrolled integer not null default 0 check (wallets_enrolled >= 0),
  new_events       integer not null default 0 check (new_events >= 0),
  gaps             integer not null default 0 check (gaps >= 0),
  failures         integer not null default 0 check (failures >= 0),
  calls_used       integer not null default 0 check (calls_used >= 0),
  stopped_reason   text check (stopped_reason is null or length(stopped_reason) <= 500)
);
create index if not exists wallet_monitor_runs_started_idx on wallet_monitor_runs (started_at desc);

alter table wallet_monitor_control enable row level security;
alter table wallet_monitor_state   enable row level security;
alter table wallet_activity_events enable row level security;
alter table wallet_monitor_runs    enable row level security;
