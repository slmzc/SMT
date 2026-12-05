-- Smart-money perpetual positions (Hyperliquid). Observations of public data, kept so changes can be told and studied later.
-- Traders followed (picked from the public leaderboard by the app's screen, or added by hand).
create table if not exists perp_traders (
  address         text primary key check (address ~ '^0x[0-9a-f]{40}$'),
  label           text,
  source          text not null check (source in ('leaderboard', 'manual')),
  rank            integer,
  account_value   numeric,
  pnl_month       numeric,
  pnl_all_time    numeric,
  roi_month       numeric,
  active          boolean not null default true,
  added_at        timestamptz not null default now(),
  last_checked_at timestamptz,
  last_error      text,
  baseline_done   boolean not null default false
);

-- The positions seen at the latest reading of each trader.
create table if not exists perp_positions (
  address        text not null references perp_traders(address) on delete cascade,
  coin           text not null,
  side           text not null check (side in ('long', 'short')),
  size           numeric not null,
  entry_px       numeric,
  position_value numeric not null,
  unrealized_pnl numeric,
  roe            numeric,
  leverage_type  text check (leverage_type in ('cross', 'isolated')),
  leverage       numeric,
  liquidation_px numeric,
  margin_used    numeric,
  first_seen_at  timestamptz not null,
  updated_at     timestamptz not null,
  primary key (address, coin)
);

-- Every change told between two readings. Never rewritten.
create table if not exists perp_events (
  id               bigint generated always as identity primary key,
  address          text not null references perp_traders(address) on delete cascade,
  coin             text not null,
  kind             text not null check (kind in ('opened', 'closed', 'increased', 'reduced', 'flipped', 'leverage')),
  side_before      text check (side_before in ('long', 'short')),
  side_after       text check (side_after in ('long', 'short')),
  size_before      numeric,
  size_after       numeric,
  notional_before  numeric,
  notional_after   numeric,
  entry_before     numeric,
  entry_after      numeric,
  leverage_before  numeric,
  leverage_after   numeric,
  last_unrealized_pnl numeric,
  near_liquidation boolean not null default false,
  observed_at      timestamptz not null,
  notified_at      timestamptz
);
create index if not exists perp_events_time on perp_events (observed_at desc);
create index if not exists perp_events_trader on perp_events (address, observed_at desc);

-- One row per reading: the account's size and its full position list, for later study.
create table if not exists perp_history (
  address        text not null references perp_traders(address) on delete cascade,
  observed_at    timestamptz not null,
  account_value  numeric not null,
  total_notional numeric not null,
  margin_used    numeric not null,
  positions      jsonb not null,
  primary key (address, observed_at)
);

alter table perp_traders enable row level security;
alter table perp_positions enable row level security;
alter table perp_events enable row level security;
alter table perp_history enable row level security;
