-- SMIA 0004 — M3: relationship graph, evidence, trace audit, provider usage budget.
-- Safe to paste into the Supabase SQL Editor. Forward-only: never edit once applied.

create table wallet_relationships (
  id                 uuid primary key default gen_random_uuid(),
  chain              text not null check (chain in ('solana','base','ethereum','bnb')),
  from_address       text not null,
  to_address         text not null,
  rel_type           text not null check (rel_type in ('transfer','funding','shared_counterparty','shared_token')),
  directed           boolean not null,
  first_seen         timestamptz not null,
  last_seen          timestamptz not null,
  evidence_count     integer not null check (evidence_count >= 1),   -- an edge without evidence is invalid
  distinct_days      integer not null check (distinct_days >= 1),
  total_sol          numeric,                                        -- null = no native-SOL evidence
  confidence         numeric not null check (confidence >= 0 and confidence <= 1),  -- evidence strength, NOT ownership
  basis              text not null check (basis in ('observed','inference')),
  via_infrastructure boolean not null default false,                -- endpoint is a known entity / hub
  is_synthetic       boolean not null default false,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint wallet_relationships_distinct_ends check (from_address <> to_address),
  constraint wallet_relationships_unique unique (chain, from_address, to_address, rel_type)
);
create index wallet_relationships_from_idx on wallet_relationships (chain, from_address);
create index wallet_relationships_to_idx   on wallet_relationships (chain, to_address);
create index wallet_relationships_conf_idx on wallet_relationships (chain, confidence desc);

create table relationship_evidence (
  id              uuid primary key default gen_random_uuid(),
  relationship_id uuid not null references wallet_relationships(id) on delete cascade,
  signature       text not null,                                    -- transaction reference (traceable proof)
  block_time      timestamptz not null,
  asset           text not null,                                    -- mint; So111…112 = native SOL
  amount          numeric not null check (amount >= 0),
  direction       text not null check (direction in ('forward','from_leg','to_leg')),
  note            text not null default '',                         -- shared counterparty / token for shared_* types
  created_at      timestamptz not null default now(),
  constraint relationship_evidence_unique unique (relationship_id, signature, asset, direction, note)
);
create index relationship_evidence_rel_idx on relationship_evidence (relationship_id, block_time);

-- One row per tracing run: the audit log of what was traced, with which limits, and how it ended.
create table trace_runs (
  id              uuid primary key default gen_random_uuid(),
  wallet_id       uuid not null references wallets(id) on delete cascade,
  chain           text not null,
  root_address    text not null,
  started_at      timestamptz not null,
  finished_at     timestamptz not null,
  status          text not null check (status in ('complete','partial','failed')),
  actor           text not null default 'user',
  limits          jsonb not null default '{}'::jsonb,
  stats           jsonb not null default '{}'::jsonb,
  partial_reasons jsonb not null default '[]'::jsonb,
  errors          jsonb not null default '[]'::jsonb
);
create index trace_runs_wallet_idx on trace_runs (wallet_id, finished_at desc);

-- Daily provider usage (API calls) — the server-enforced budget reads this.
create table provider_usage (
  provider   text not null,
  day        date not null,
  calls      integer not null default 0 check (calls >= 0),
  updated_at timestamptz not null default now(),
  primary key (provider, day)
);

-- Atomic increment (plain SQL function; no race between concurrent traces).
create function add_provider_usage(p_provider text, p_day date, p_calls integer)
returns integer
language sql
as $$
  insert into provider_usage (provider, day, calls) values (p_provider, p_day, greatest(p_calls, 0))
  on conflict (provider, day) do update set calls = provider_usage.calls + greatest(p_calls, 0), updated_at = now()
  returning calls;
$$;

-- Deny-by-default, like every other table (all access is server-side with the service role).
alter table wallet_relationships enable row level security;
alter table relationship_evidence enable row level security;
alter table trace_runs enable row level security;
alter table provider_usage enable row level security;
revoke all on wallet_relationships, relationship_evidence, trace_runs, provider_usage from anon, authenticated;
grant all on wallet_relationships, relationship_evidence, trace_runs, provider_usage to service_role;
revoke all on function add_provider_usage(text, date, integer) from public, anon, authenticated;
grant execute on function add_provider_usage(text, date, integer) to service_role;
