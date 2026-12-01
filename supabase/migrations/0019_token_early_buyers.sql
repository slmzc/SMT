-- SMR-M5: per-token early-buyer observations. One row per (token, wallet): re-running an extraction is idempotent
-- and keeps the EARLIEST observed buy. Rows are evidence only (no wallet qualification, no score).
-- Infrastructure addresses (programs / pools / routers / exchanges / high-frequency) are stored TAGGED and excluded from ranking.

create table if not exists token_early_buyers (
  id uuid primary key default gen_random_uuid(),
  token_id uuid not null references tokens(id) on delete cascade,
  chain text not null,
  mint text not null,
  wallet_address text not null,
  rank integer check (rank is null or rank >= 1),
  excluded boolean not null default false,
  tag text check (tag is null or tag in ('program','pool','router','exchange','bridge','treasury','faucet','high_frequency')),
  tag_label text,
  first_buy_at timestamptz not null,
  signature text not null,
  side text not null default 'buy' check (side in ('buy','sell')),
  token_amount numeric,
  quote_amount numeric,
  quote_kind text check (quote_kind is null or quote_kind in ('SOL','USD','OTHER')),
  dex_source text,
  provider text not null,
  launch_reached boolean not null default false,
  observed_at timestamptz not null default now(),
  unique (token_id, wallet_address),
  check ((excluded and tag is not null and rank is null) or (not excluded and rank is not null))
);

create index if not exists token_early_buyers_token_idx on token_early_buyers (token_id, excluded, rank);
create index if not exists token_early_buyers_wallet_idx on token_early_buyers (chain, wallet_address);

alter table token_early_buyers enable row level security;
