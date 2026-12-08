-- Pool Monitor: dark pool discovery, liquidity monitoring, flash crash detection
-- Data flows: local Python script writes → SMR web app reads

-- Tokens/pools we actively monitor
create table if not exists pool_watches (
  id            bigint generated always as identity primary key,
  chain         text not null default 'ethereum',
  token_address text not null,
  token_symbol  text,
  token_name    text,
  active        boolean not null default true,
  added_at      timestamptz not null default now(),
  notes         text,
  unique (chain, token_address)
);

-- Discovered pools for watched tokens
create table if not exists pool_discoveries (
  id              bigint generated always as identity primary key,
  watch_id        bigint not null references pool_watches(id) on delete cascade,
  chain           text not null,
  dex_name        text not null,              -- e.g. "Uniswap V3", "Sushiswap"
  pool_address    text not null,
  pair_token      text,                       -- the other token in the pair
  pair_symbol     text,
  pool_type       text default 'amm',         -- amm | clmm | stable | weighted
  fee_tier        numeric,                    -- e.g. 0.003 for 0.3%
  tvl_usd         numeric,
  reserve0        numeric,
  reserve1        numeric,
  price           numeric,                    -- price of watched token in this pool
  price_deviation_pct numeric,                -- vs main pool price (%)
  last_checked_at timestamptz not null default now(),
  discovered_at   timestamptz not null default now(),
  is_main_pool    boolean not null default false,
  unique (chain, pool_address)
);

-- Liquidity events (add/remove liquidity, significant reserve changes)
create table if not exists pool_events (
  id              bigint generated always as identity primary key,
  pool_id         bigint not null references pool_discoveries(id) on delete cascade,
  event_type      text not null,              -- 'add_liquidity' | 'remove_liquidity' | 'tvl_drop' | 'reserve_change'
  tx_hash         text,
  block_number    bigint,
  actor_address   text,                       -- who added/removed liquidity
  amount_usd      numeric,
  tvl_before      numeric,
  tvl_after       numeric,
  tvl_change_pct  numeric,
  price_before    numeric,
  price_after     numeric,
  details         jsonb,
  detected_at     timestamptz not null default now()
);

-- Flash crash / wick attack alerts
create table if not exists pool_alerts (
  id              bigint generated always as identity primary key,
  pool_id         bigint references pool_discoveries(id) on delete set null,
  watch_id        bigint references pool_watches(id) on delete cascade,
  alert_type      text not null,              -- 'flash_crash' | 'liquidity_pull' | 'price_anomaly' | 'wick_attack'
  severity        text not null default 'medium', -- 'low' | 'medium' | 'high' | 'critical'
  chain           text not null,
  token_address   text not null,
  pool_address    text,
  price_before    numeric,
  price_low       numeric,                    -- lowest price during event
  price_after     numeric,                    -- price after recovery
  crash_pct       numeric,                    -- max drawdown %
  recovery_time_s integer,                    -- seconds to recover
  tvl_before      numeric,
  tvl_during      numeric,
  related_tx      text[],                     -- transaction hashes
  beneficiary     text[],                     -- addresses that bought at the low
  details         jsonb,
  acknowledged    boolean not null default false,
  detected_at     timestamptz not null default now()
);

-- Monitor heartbeat — script reports it's alive
create table if not exists pool_monitor_status (
  id              bigint generated always as identity primary key,
  instance_id     text not null unique,       -- unique per running script
  started_at      timestamptz not null default now(),
  last_heartbeat  timestamptz not null default now(),
  pools_watched   integer default 0,
  events_found    integer default 0,
  alerts_raised   integer default 0,
  status          text not null default 'running',  -- 'running' | 'stopped' | 'error'
  error_message   text,
  config          jsonb                       -- current scan config
);

create index if not exists idx_pool_discoveries_watch on pool_discoveries(watch_id);
create index if not exists idx_pool_discoveries_chain on pool_discoveries(chain, dex_name);
create index if not exists idx_pool_events_pool on pool_events(pool_id);
create index if not exists idx_pool_events_time on pool_events(detected_at desc);
create index if not exists idx_pool_alerts_watch on pool_alerts(watch_id);
create index if not exists idx_pool_alerts_time on pool_alerts(detected_at desc);
create index if not exists idx_pool_alerts_type on pool_alerts(alert_type, severity);
