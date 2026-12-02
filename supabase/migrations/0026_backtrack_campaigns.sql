-- SMR-M9: reverse discovery from historical winner tokens (bounded, resumable, auditable).
-- The 0016 tables (seed-wallet campaigns) are left unchanged. A row here is research evidence, never proof of insider status.
create table if not exists backtrack_campaigns (
  id             uuid primary key default gen_random_uuid(),
  name           text not null check (length(name) between 3 and 80),
  status         text not null default 'draft' check (status in ('draft','paused','completed','budget_exhausted')),
  phase          text not null default 'extract' check (phase in ('extract','investigate','done')),
  settings       jsonb not null,
  api_calls_used integer not null default 0 check (api_calls_used >= 0),
  below_minimum  integer not null default 0 check (below_minimum >= 0),
  over_cap       integer not null default 0 check (over_cap >= 0),
  note           text,
  lease_holder   text,
  lease_until    timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);

create table if not exists backtrack_campaign_tokens (
  campaign_id    uuid not null references backtrack_campaigns(id) on delete cascade,
  token_id       uuid not null references tokens(id),
  position       integer not null,
  chain          text not null check (chain = 'solana'),
  mint           text not null,
  symbol         text,
  status         text not null default 'pending' check (status in ('pending','done','failed','skipped')),
  attempts       integer not null default 0 check (attempts >= 0),
  pages_used     integer not null default 0 check (pages_used >= 0),
  buyers_found   integer not null default 0 check (buyers_found >= 0),
  launch_reached boolean not null default false,
  note           text,
  primary key (campaign_id, token_id)
);

create table if not exists backtrack_campaign_wallets (
  campaign_id      uuid not null references backtrack_campaigns(id) on delete cascade,
  address          text not null,
  position         integer not null,
  chain            text not null check (chain = 'solana'),
  wallet_id        uuid references wallets(id) on delete set null,
  status           text not null default 'pending' check (status in ('pending','done','failed','skipped')),
  attempts         integer not null default 0 check (attempts >= 0),
  -- [{tokenId, mint, symbol, firstBuyAt, signature, rank, launchReached}]
  evidence         jsonb not null check (jsonb_typeof(evidence) = 'array' and jsonb_array_length(evidence) > 0),
  outcomes         jsonb,
  history_complete boolean,
  score            numeric,
  confidence       numeric,
  lifecycle_state  text,
  note             text,
  primary key (campaign_id, address)
);

alter table backtrack_campaigns enable row level security;
alter table backtrack_campaign_tokens enable row level security;
alter table backtrack_campaign_wallets enable row level security;
