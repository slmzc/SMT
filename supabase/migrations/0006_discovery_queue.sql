-- SMIA 0006 — M4.6: discovery queue mechanics (claim, lease, retry, priority recompute).
-- Forward-only: never edit once applied. Safe to paste into Supabase SQL Editor.
-- Priority is processing order only, never a score (D6 from M4 plan).

-- Claim up to p_limit queued candidates for investigation (FOR UPDATE SKIP LOCKED → safe concurrent workers).
-- Sets status = 'investigating', records lease_until, writes history row, increments attempts.
create or replace function claim_candidates(
  p_limit         integer default 5,
  p_lease_seconds integer default 600,   -- 10 minutes
  p_now           timestamptz default now()
)
returns setof discovery_candidates
language plpgsql
as $$
begin
  return query
  with claimed as (
    select dc.id
    from   discovery_candidates dc
    where  dc.status = 'queued'
    and    (dc.next_attempt_at is null or dc.next_attempt_at <= p_now)
    order  by dc.priority desc, dc.next_attempt_at asc nulls first, dc.created_at asc
    limit  p_limit
    for    update skip locked
  ),
  updated as (
    update discovery_candidates dc
    set    status            = 'investigating',
           lease_until       = p_now + make_interval(secs => p_lease_seconds),
           attempts          = dc.attempts + 1,
           updated_at        = p_now,
           status_changed_at = p_now
    from   claimed
    where  dc.id = claimed.id
    returning dc.*
  ),
  history as (
    insert into candidate_status_history (candidate_id, from_status, to_status, reason_code, reason, actor, changed_at)
    select id, 'queued', 'investigating', null, 'claimed for investigation', 'worker', p_now
    from   updated
  )
  select * from updated;
end;
$$;

-- Release investigating candidates whose lease has expired back to queued.
-- Writes a history row for each released candidate.
create or replace function release_expired_leases(
  p_now timestamptz default now()
)
returns integer
language plpgsql
as $$
declare
  v_count integer;
begin
  with released as (
    update discovery_candidates
    set    status            = 'queued',
           lease_until       = null,
           updated_at        = p_now,
           status_changed_at = p_now
    where  status = 'investigating'
    and    lease_until is not null
    and    lease_until < p_now
    returning id
  ),
  history as (
    insert into candidate_status_history (candidate_id, from_status, to_status, reason_code, reason, actor, changed_at)
    select id, 'investigating', 'queued', 'lease_expired', 'lease expired — returned to queue', 'worker', p_now
    from   released
  )
  select count(*) into v_count from released;
  return v_count;
end;
$$;

-- Index to support efficient lease-expiry release.
create index if not exists discovery_candidates_lease_idx
  on discovery_candidates (lease_until)
  where status = 'investigating' and lease_until is not null;
