-- SMR-M2: persistent token/asset registry and intake history.
-- A manually entered contract/mint is a TOKEN record, never a wallet record.

create table if not exists tokens (
  id uuid primary key default gen_random_uuid(),
  chain text not null check (chain in ('solana','base','ethereum','bnb')),
  address text not null,
  symbol text,
  name text,
  decimals integer,
  logo_url text,
  description text,
  tags text[] not null default '{}',
  status text not null default 'active' check (status in ('active','archived','excluded')),
  source text not null,
  intake_count integer not null default 1,
  metadata jsonb not null default '{}'::jsonb,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (chain, address)
);

create index if not exists tokens_chain_status_idx on tokens (chain, status);
create index if not exists tokens_symbol_idx on tokens (lower(symbol));
create index if not exists tokens_last_seen_idx on tokens (last_seen_at desc);

create table if not exists token_intake_events (
  id uuid primary key default gen_random_uuid(),
  token_id uuid not null references tokens(id) on delete cascade,
  source text not null,
  reason text not null,
  dedupe_key text not null,
  actor text not null default 'system',
  seen_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb,
  unique (token_id, source, dedupe_key)
);

create index if not exists token_intake_events_token_idx on token_intake_events (token_id, seen_at desc);

-- Deny-by-default RLS: all access is server-side with the service-role key.
alter table tokens enable row level security;
alter table token_intake_events enable row level security;
