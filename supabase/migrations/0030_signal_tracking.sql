-- Radar signals as they were seen, with the price at that moment and what the price did later; and "last seen alive" marks.
create table if not exists radar_signals (
  id             uuid primary key default gen_random_uuid(),
  dedupe_key     text not null unique,
  kind           text not null check (kind in ('buy','sell')),
  mint           text not null check (length(mint) > 0),
  created_at     timestamptz not null,
  independent    integer not null check (independent >= 1),
  wallets        jsonb not null default '[]'::jsonb,
  price_usd      numeric check (price_usd is null or price_usd > 0),
  market_cap_usd numeric check (market_cap_usd is null or market_cap_usd >= 0),
  outcomes       jsonb not null default '{}'::jsonb,
  notified_at    timestamptz,
  is_synthetic   boolean not null default false
);
create index if not exists radar_signals_created on radar_signals (created_at desc);
alter table radar_signals enable row level security;

create table if not exists app_heartbeats (
  name text primary key check (length(name) between 1 and 40),
  at   timestamptz not null,
  note text check (length(note) <= 300)
);
alter table app_heartbeats enable row level security;
