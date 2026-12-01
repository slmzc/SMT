-- SMIA 0005 — M4.1: candidate data model, status history, rejection log, discovery targets.
-- Safe to paste into the Supabase SQL Editor. Forward-only: never edit once applied.
-- A candidate is NOT a score: 'qualified' only means a preliminary screen passed (M4 plan D4).

-- D1: one candidate row per canonical wallet (wallet_id unique).
create table discovery_candidates (
  id                    uuid primary key default gen_random_uuid(),
  wallet_id             uuid not null references wallets(id) on delete cascade,
  status                text not null default 'new'
                        check (status in ('new','queued','investigating','qualified','rejected','archived')),
  reason_code           text check (reason_code is null or length(reason_code) between 1 and 64),
  reason                text check (reason is null or length(reason) <= 1000),
  priority              numeric(5,2) not null default 0 check (priority between 0 and 100),  -- processing order only, never a score (D6)
  priority_version      text,
  priority_components   jsonb not null default '{}'::jsonb,
  attempts              integer not null default 0 check (attempts >= 0),
  next_attempt_at       timestamptz,
  lease_until           timestamptz,
  last_error            text check (last_error is null or length(last_error) <= 1000),
  qualification_version text,
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now(),
  status_changed_at     timestamptz not null default now(),
  constraint discovery_candidates_wallet_key unique (wallet_id),
  -- D3: a candidate rejected after its wallet exists must carry a reason code.
  constraint discovery_candidates_rejected_has_code check (status <> 'rejected' or reason_code is not null)
);
create index discovery_candidates_status_idx on discovery_candidates (status, priority desc);
create index discovery_candidates_next_attempt_idx on discovery_candidates (next_attempt_at) where status = 'queued';

-- Every status change (including creation: from_status is null) leaves one row here.
create table candidate_status_history (
  id           bigint generated always as identity primary key,
  candidate_id uuid not null references discovery_candidates(id) on delete cascade,
  from_status  text check (from_status is null or from_status in ('new','queued','investigating','qualified','rejected','archived')),
  to_status    text not null check (to_status in ('new','queued','investigating','qualified','rejected','archived')),
  reason_code  text,
  reason       text,
  actor        text not null,
  changed_at   timestamptz not null default now()
);
create index candidate_status_history_idx on candidate_status_history (candidate_id, changed_at, id);

-- D3: rejections that happen BEFORE a wallet record exists (invalid address, known entity ...).
create table discovery_rejections (
  id          bigint generated always as identity primary key,
  chain       text not null check (chain in ('solana','base','ethereum','bnb')),
  raw_address text not null check (length(raw_address) <= 200),
  source      text not null,
  reason_code text not null check (length(reason_code) between 1 and 64),
  reason      text not null default '',
  run_id      uuid,                 -- discovery_runs arrives in 0007; deliberately no foreign key yet
  seen_at     timestamptz not null,
  created_at  timestamptz not null default now()
);
create index discovery_rejections_seen_idx on discovery_rejections (seen_at desc);
create index discovery_rejections_code_idx on discovery_rejections (reason_code, seen_at desc);

-- Tokens the user wants scanned (used from M4.4). Small by design; the full token registry is M7.
create table discovery_targets (
  id              uuid primary key default gen_random_uuid(),
  chain           text not null check (chain in ('solana','base','ethereum','bnb')),
  mint            text not null check (length(mint) between 20 and 100),
  label           text,
  enabled         boolean not null default true,
  last_scanned_at timestamptz,
  created_at      timestamptz not null default now(),
  constraint discovery_targets_chain_mint_key unique (chain, mint)
);

-- The status transition matrix. MUST stay identical to canTransition() in packages/shared (a test compares all 36 pairs).
create function candidate_transition_allowed(p_from text, p_to text)
returns boolean
language sql
immutable
as $fn$
  select (p_from, p_to) in (
    ('new','queued'), ('new','rejected'), ('new','archived'),
    ('queued','investigating'), ('queued','rejected'), ('queued','archived'),
    ('investigating','qualified'), ('investigating','rejected'), ('investigating','queued'), ('investigating','archived'),
    ('qualified','archived'), ('qualified','investigating'),
    ('rejected','queued'), ('rejected','archived'),
    ('archived','new')
  );
$fn$;

-- The ONLY way a candidate's status changes: validates, updates and writes the history row in one transaction.
-- Errors (message prefix is parsed by the app): candidate_not_found | status_conflict | invalid_transition | reason_code_required
create function transition_candidate(
  p_candidate_id  uuid,
  p_to            text,
  p_reason_code   text,
  p_reason        text,
  p_actor         text,
  p_expected_from text default null,
  p_now           timestamptz default now()
) returns table (out_from text, out_to text)
language plpgsql as $fn$
declare
  v_from text;
begin
  v_from := (select c.status from discovery_candidates c where c.id = p_candidate_id for update);
  if v_from is null then
    raise exception 'candidate_not_found: %', p_candidate_id;
  end if;
  if p_expected_from is not null and p_expected_from <> v_from then
    raise exception 'status_conflict: expected % but found %', p_expected_from, v_from;
  end if;
  if not candidate_transition_allowed(v_from, p_to) then
    raise exception 'invalid_transition: % -> %', v_from, p_to;
  end if;
  if p_to = 'rejected' and (p_reason_code is null or length(trim(p_reason_code)) = 0) then
    raise exception 'reason_code_required: rejected needs a reason code';
  end if;

  update discovery_candidates c
     set status            = p_to,
         reason_code       = p_reason_code,
         reason            = p_reason,
         lease_until       = null,
         updated_at        = p_now,
         status_changed_at = p_now
   where c.id = p_candidate_id;

  insert into candidate_status_history (candidate_id, from_status, to_status, reason_code, reason, actor, changed_at)
  values (p_candidate_id, v_from, p_to, p_reason_code, p_reason, p_actor, p_now);

  out_from := v_from;
  out_to := p_to;
  return next;
end;
$fn$;

-- Creation is idempotent per wallet (D1) and writes the initial history row (from_status null -> 'new').
create function create_candidate(
  p_wallet_id    uuid,
  p_reason_code  text,
  p_reason       text,
  p_priority     numeric,
  p_priority_version text,
  p_priority_components jsonb,
  p_actor        text,
  p_now          timestamptz default now()
) returns table (out_candidate_id uuid, out_created boolean)
language plpgsql as $fn$
declare
  v_id   uuid;
  v_rows int;
begin
  insert into discovery_candidates (wallet_id, status, reason_code, reason, priority, priority_version, priority_components, created_at, updated_at, status_changed_at)
  values (p_wallet_id, 'new', p_reason_code, p_reason, coalesce(p_priority, 0), p_priority_version, coalesce(p_priority_components, '{}'::jsonb), p_now, p_now, p_now)
  on conflict (wallet_id) do nothing;
  get diagnostics v_rows = row_count;
  out_created := (v_rows = 1);

  v_id := (select c.id from discovery_candidates c where c.wallet_id = p_wallet_id);
  if out_created then
    insert into candidate_status_history (candidate_id, from_status, to_status, reason_code, reason, actor, changed_at)
    values (v_id, null, 'new', p_reason_code, p_reason, p_actor, p_now);
  end if;

  out_candidate_id := v_id;
  return next;
end;
$fn$;

-- Same columns as before, same order; the new column is appended at the end (create or replace requires this).
create or replace view wallet_overview with (security_invoker = true) as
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
  s.calculated_at as latest_scored_at,
  (select c.status from discovery_candidates c where c.wallet_id = w.id) as candidate_status
from wallets w
left join lateral (
  select * from wallet_scores ws where ws.wallet_id = w.id order by ws.calculated_at desc limit 1
) s on true;

-- Deny-by-default, like every other table (all access is server-side with the service role).
alter table discovery_candidates      enable row level security;
alter table candidate_status_history  enable row level security;
alter table discovery_rejections      enable row level security;
alter table discovery_targets         enable row level security;
revoke all on discovery_candidates, candidate_status_history, discovery_rejections, discovery_targets from anon, authenticated;
grant all on discovery_candidates, candidate_status_history, discovery_rejections, discovery_targets to service_role;
revoke all on function candidate_transition_allowed(text, text) from public, anon, authenticated;
revoke all on function transition_candidate(uuid, text, text, text, text, text, timestamptz) from public, anon, authenticated;
revoke all on function create_candidate(uuid, text, text, numeric, text, jsonb, text, timestamptz) from public, anon, authenticated;
grant execute on function candidate_transition_allowed(text, text) to service_role;
grant execute on function transition_candidate(uuid, text, text, text, text, text, timestamptz) to service_role;
grant execute on function create_candidate(uuid, text, text, numeric, text, jsonb, text, timestamptz) to service_role;
