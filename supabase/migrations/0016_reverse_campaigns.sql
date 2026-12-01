-- SMR-M9: reverse discovery campaigns from historical winners.
-- A campaign is an explicit, auditable investigation; it never proves insider status.

create table if not exists reverse_campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  status text not null default 'draft' check (status in ('draft','running','completed','failed')),
  seed_count integer not null default 0,
  checkpoint jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists reverse_campaign_seeds (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references reverse_campaigns(id) on delete cascade,
  wallet_id uuid not null references wallets(id) on delete cascade,
  added_at timestamptz not null default now(),
  unique (campaign_id, wallet_id)
);

create index if not exists reverse_campaign_seeds_campaign_idx on reverse_campaign_seeds (campaign_id);

alter table reverse_campaigns enable row level security;
alter table reverse_campaign_seeds enable row level security;
