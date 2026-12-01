-- SMR-M10: wallet clusters. A cluster is an inference from shared evidence, never proof of common ownership.

create table if not exists wallet_clusters (
  id uuid primary key default gen_random_uuid(),
  chain text not null,
  label text,
  size integer not null default 0,
  evidence jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists wallet_cluster_members (
  id uuid primary key default gen_random_uuid(),
  cluster_id uuid not null references wallet_clusters(id) on delete cascade,
  wallet_id uuid not null references wallets(id) on delete cascade,
  added_at timestamptz not null default now(),
  unique (cluster_id, wallet_id)
);

create index if not exists wallet_cluster_members_cluster_idx on wallet_cluster_members (cluster_id);
create index if not exists wallet_clusters_chain_idx on wallet_clusters (chain, size desc);

alter table wallet_clusters enable row level security;
alter table wallet_cluster_members enable row level security;
