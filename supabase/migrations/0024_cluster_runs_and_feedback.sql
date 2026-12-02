-- SMR-M10 — versioned cluster runs and reviewer feedback (confirm / dismiss).
-- A cluster is an INFERENCE from relationship edges, never proof of common ownership.
-- * wallet_cluster_runs: every rebuild is a numbered run (algorithm + params + counts). Older runs are kept (the app prunes to the newest 20 per chain).
--   status 'building' rows are never read as "the latest run": a rebuild that fails half-way cannot replace the last good one.
-- * wallet_clusters (0017) gains run_id, cluster_key (hash of chain + sorted members) and member_addresses (every member, including
--   addresses that are not rows in `wallets`, so the key can always be recomputed). Existing rows become run 0 ("cluster-1").
-- * wallet_cluster_feedback: append-only decisions keyed by cluster_key. NOT a foreign key on purpose: decisions outlive pruned runs.

create table if not exists wallet_cluster_runs (
  id            uuid primary key default gen_random_uuid(),
  chain         text not null check (length(btrim(chain)) > 0),
  version       integer not null check (version >= 0),
  algorithm     text not null check (length(btrim(algorithm)) between 1 and 40),
  params        jsonb not null default '{}'::jsonb,
  status        text not null default 'building' check (status in ('building','complete')),
  edge_count    integer not null default 0 check (edge_count >= 0),
  wallet_count  integer not null default 0 check (wallet_count >= 0),
  cluster_count integer not null default 0 check (cluster_count >= 0),
  created_at    timestamptz not null default now(),
  unique (chain, version)
);
create index if not exists wallet_cluster_runs_chain_idx on wallet_cluster_runs (chain, version desc);

alter table wallet_clusters add column if not exists run_id uuid references wallet_cluster_runs(id) on delete cascade;
alter table wallet_clusters add column if not exists cluster_key text;
alter table wallet_clusters add column if not exists member_addresses text[] not null default '{}';
create index if not exists wallet_clusters_run_idx on wallet_clusters (run_id);
-- One cluster per member set per run (rows stored before this migration have no key and are exempt).
create unique index if not exists wallet_clusters_run_key_uidx on wallet_clusters (run_id, cluster_key) where cluster_key is not null;

-- Backfill: clusters stored before versioning become run 0 of their chain. Safe to run twice.
insert into wallet_cluster_runs (chain, version, algorithm, status, cluster_count, created_at)
  select chain, 0, 'cluster-1', 'complete', count(*)::int, min(created_at)
  from wallet_clusters where run_id is null group by chain
  on conflict (chain, version) do nothing;
update wallet_clusters c set run_id = r.id
  from wallet_cluster_runs r
  where c.run_id is null and r.chain = c.chain and r.version = 0;

create table if not exists wallet_cluster_feedback (
  id          uuid primary key default gen_random_uuid(),
  -- Insert order. "Newest decision" is decided by this number, never by timestamp ties.
  seq         bigint generated always as identity,
  chain       text not null check (chain in ('solana','base','ethereum','bnb')),
  cluster_key text not null check (length(cluster_key) between 3 and 64),
  members     text[] not null check (cardinality(members) >= 2),
  verdict     text not null check (verdict in ('confirmed','dismissed')),
  actor       text not null check (length(btrim(actor)) between 1 and 60),
  -- A decision is a user judgement and needs an audit note of at least 10 characters.
  note        text not null check (length(btrim(note)) between 10 and 500),
  created_at  timestamptz not null default now()
);
create index if not exists wallet_cluster_feedback_key_idx on wallet_cluster_feedback (chain, cluster_key, seq desc);

-- Append-only: decisions are never edited or deleted (a new decision supersedes the old one).
create or replace function wallet_cluster_feedback_append_only() returns trigger language plpgsql as $$
begin
  raise exception 'wallet_cluster_feedback is append-only';
end $$;
drop trigger if exists wallet_cluster_feedback_no_change on wallet_cluster_feedback;
create trigger wallet_cluster_feedback_no_change before update or delete on wallet_cluster_feedback
  for each row execute function wallet_cluster_feedback_append_only();

-- Newest decision per cluster key: what the review status of a cluster is computed from.
create or replace view wallet_cluster_review_latest with (security_invoker = true) as
  select distinct on (chain, cluster_key) id, seq, chain, cluster_key, members, verdict, actor, note, created_at
  from wallet_cluster_feedback
  order by chain, cluster_key, seq desc;

alter table wallet_cluster_runs enable row level security;
alter table wallet_cluster_feedback enable row level security;
