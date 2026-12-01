-- SMIA 0003 — M2: normalized trades (one row per token leg of a swap).
-- Plain DDL only (no PL/pgSQL), safe to paste into the Supabase SQL Editor.

create table wallet_trades (
  id           uuid primary key default gen_random_uuid(),
  wallet_id    uuid not null references wallets(id) on delete cascade,
  signature    text not null,                       -- source transaction reference (required evidence)
  block_time   timestamptz not null,
  source       text not null default 'UNKNOWN',     -- DEX / aggregator label from the provider
  side         text not null check (side in ('buy','sell')),
  token_mint   text not null,
  token_amount numeric not null check (token_amount > 0),
  quote_mint   text not null,
  quote_amount numeric not null check (quote_amount > 0),
  quote_kind   text not null check (quote_kind in ('SOL','USD','OTHER')),  -- OTHER = unpriced
  provider     text not null default 'helius',
  created_at   timestamptz not null default now(),
  constraint wallet_trades_unique unique (wallet_id, signature, token_mint, side)
);
create index wallet_trades_wallet_time_idx on wallet_trades (wallet_id, block_time desc);

alter table wallet_trades enable row level security;
revoke all on wallet_trades from anon, authenticated;
grant all on wallet_trades to service_role;
