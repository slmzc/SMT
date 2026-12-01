-- SMIA 0001 — M0/M1 foundation: permanent wallet database.
-- Identity = (chain, normalized address). Addresses are normalized by the application
-- (Solana: case-sensitive base58; EVM: lower-case hex) and enforced here as a safety net.

create table wallets (
  id             uuid primary key default gen_random_uuid(),
  chain          text not null check (chain in ('solana','base','ethereum','bnb')),
  address        text not null check (length(address) between 20 and 100),
  display_label  text,
  status         text not null default 'active' check (status in ('active','archived','excluded')),
  status_reason  text,
  is_watchlisted boolean not null default false,
  is_monitored   boolean not null default false,
  is_synthetic   boolean not null default false,
  first_seen_at  timestamptz not null,
  last_seen_at   timestamptz not null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint wallets_chain_address_key unique (chain, address),
  constraint wallets_evm_lowercase check (chain = 'solana' or address = lower(address)),
  constraint wallets_seen_order check (last_seen_at >= first_seen_at)
);
create index wallets_status_idx    on wallets (status);
create index wallets_last_seen_idx on wallets (last_seen_at desc);

create table wallet_tags (
  wallet_id  uuid not null references wallets(id) on delete cascade,
  tag        text not null check (tag = lower(tag) and length(tag) between 1 and 32),
  origin     text not null default 'user' check (origin in ('auto','user')),
  created_at timestamptz not null default now(),
  primary key (wallet_id, tag)
);
create index wallet_tags_tag_idx on wallet_tags (tag);

create table discovery_sources (
  id         text primary key,            -- e.g. 'manual', 'helius:early-buyers'
  label      text not null,
  enabled    boolean not null default true,
  config     jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table discovery_events (
  id         uuid primary key default gen_random_uuid(),
  wallet_id  uuid not null references wallets(id) on delete cascade,
  source     text not null,
  reason     text not null,
  dedupe_key text not null,
  seen_at    timestamptz not null,
  metadata   jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  -- Repeated polling of the same event is recorded once.
  constraint discovery_events_dedupe unique (wallet_id, source, dedupe_key)
);
create index discovery_events_wallet_idx on discovery_events (wallet_id, seen_at desc);

-- Score history. Score, confidence and risk are separate columns by design (roadmap 2.2).
create table wallet_scores (
  id            uuid primary key default gen_random_uuid(),
  wallet_id     uuid not null references wallets(id) on delete cascade,
  score_version text not null,
  score         numeric(5,2) not null check (score between 0 and 100),
  confidence    numeric(4,3) not null check (confidence between 0 and 1),
  risk          numeric(5,2) not null check (risk between 0 and 100),
  components    jsonb not null default '{}'::jsonb,
  explanation   text not null default '',
  calculated_at timestamptz not null default now()
);
create index wallet_scores_wallet_idx on wallet_scores (wallet_id, calculated_at desc);

create table wallet_metrics_snapshots (
  id          uuid primary key default gen_random_uuid(),
  wallet_id   uuid not null references wallets(id) on delete cascade,
  captured_at timestamptz not null default now(),
  source      text not null,
  metrics     jsonb not null default '{}'::jsonb,
  coverage    jsonb not null default '{}'::jsonb   -- what data is missing; never hidden
);
create index wallet_metrics_wallet_idx on wallet_metrics_snapshots (wallet_id, captured_at desc);

create table user_notes (
  id         uuid primary key default gen_random_uuid(),
  wallet_id  uuid not null references wallets(id) on delete cascade,
  body       text not null check (length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index user_notes_wallet_idx on user_notes (wallet_id, created_at desc);

create table known_entities (
  chain      text not null check (chain in ('solana','base','ethereum','bnb')),
  address    text not null,
  kind       text not null check (kind in ('exchange','bridge','router','lp','treasury','faucet','service')),
  label      text not null,
  source     text not null default 'manual',
  created_at timestamptz not null default now(),
  primary key (chain, address)
);

create table audit_log (
  id          bigint generated always as identity primary key,
  actor       text not null,
  action      text not null,
  entity_type text not null,
  entity_id   text not null,
  detail      jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);
create index audit_log_entity_idx on audit_log (entity_type, entity_id, created_at desc);

-- Read model used by the wallet database UI: latest score + tags + provenance count.
create view wallet_overview with (security_invoker = true) as
select
  w.*,
  coalesce((select array_agg(t.tag order by t.tag) from wallet_tags t where t.wallet_id = w.id), '{}') as tags,
  coalesce((select array_agg(t.tag order by t.tag) from wallet_tags t where t.wallet_id = w.id and t.origin = 'auto'), '{}') as auto_tags,
  (select count(*) from discovery_events d where d.wallet_id = w.id)::int as discovery_count,
  s.id            as latest_score_id,
  s.score         as latest_score,
  s.confidence    as latest_confidence,
  s.risk          as latest_risk,
  s.score_version as latest_score_version,
  s.components    as latest_components,
  s.explanation   as latest_explanation,
  s.calculated_at as latest_scored_at
from wallets w
left join lateral (
  select * from wallet_scores ws where ws.wallet_id = w.id order by ws.calculated_at desc limit 1
) s on true;

-- Atomic, idempotent ingestion. One canonical wallet per (chain,address); provenance merges.
-- Status is NEVER modified here: archived/excluded wallets are not auto-reactivated.
-- (Written without SELECT/RETURNING ... INTO and with a named $fn$ tag so the Supabase SQL Editor
--  does not mistake it for table creation and corrupt the script.)
create or replace function ingest_discovery(
  p_chain      text,
  p_address    text,
  p_source     text,
  p_reason     text,
  p_dedupe_key text,
  p_seen_at    timestamptz,
  p_metadata   jsonb default '{}'::jsonb,
  p_synthetic  boolean default false
) returns table (out_wallet_id uuid, out_wallet_created boolean, out_event_added boolean, out_status text)
language plpgsql as $fn$
declare
  v_id   uuid;
  v_rows int;
begin
  insert into wallets (chain, address, first_seen_at, last_seen_at, is_synthetic)
  values (p_chain, p_address, p_seen_at, p_seen_at, p_synthetic)
  on conflict (chain, address) do nothing;
  get diagnostics v_rows = row_count;
  out_wallet_created := (v_rows = 1);

  v_id := (select w.id from wallets w where w.chain = p_chain and w.address = p_address);

  if not out_wallet_created then
    update wallets w
       set first_seen_at = least(w.first_seen_at, p_seen_at),
           last_seen_at  = greatest(w.last_seen_at, p_seen_at),
           updated_at    = now()
     where w.id = v_id;
  end if;

  insert into discovery_events (wallet_id, source, reason, dedupe_key, seen_at, metadata)
  values (v_id, p_source, p_reason, p_dedupe_key, p_seen_at, coalesce(p_metadata, '{}'::jsonb))
  on conflict (wallet_id, source, dedupe_key) do nothing;
  get diagnostics v_rows = row_count;
  out_event_added := (v_rows = 1);

  out_wallet_id := v_id;
  out_status := (select w.status from wallets w where w.id = v_id);
  return next;
end;
$fn$;
