-- SMR-M3: token research snapshots. Each snapshot is source-attributed and timestamped.

create table if not exists token_metadata_snapshots (
  id uuid primary key default gen_random_uuid(),
  token_id uuid not null references tokens(id) on delete cascade,
  source text not null,
  name text,
  symbol text,
  decimals integer,
  logo_url text,
  description text,
  tags jsonb not null default '[]'::jsonb,
  metadata jsonb not null default '{}'::jsonb,
  fetched_at timestamptz not null default now(),
  unique (token_id, source, fetched_at)
);

create index if not exists token_metadata_snapshots_token_idx on token_metadata_snapshots (token_id, fetched_at desc);

create table if not exists token_market_snapshots (
  id uuid primary key default gen_random_uuid(),
  token_id uuid not null references tokens(id) on delete cascade,
  source text not null,
  price_usd numeric,
  liquidity_usd numeric,
  volume_24h_usd numeric,
  market_cap_usd numeric,
  fdv_usd numeric,
  pair_address text,
  dex text,
  metadata jsonb not null default '{}'::jsonb,
  fetched_at timestamptz not null default now()
);

create index if not exists token_market_snapshots_token_idx on token_market_snapshots (token_id, fetched_at desc);

alter table token_metadata_snapshots enable row level security;
alter table token_market_snapshots enable row level security;
