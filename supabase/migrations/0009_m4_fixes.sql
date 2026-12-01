-- SMIA 0009 — M4 review fixes (v0.4.1). Forward-only: never edit once applied.
-- 1) Atomic defer / retry: status change, backoff timestamp and attempt refund happen in ONE transaction, so a
--    concurrent worker can never claim a candidate before its backoff is set.
-- 2) Lock down claim_candidates / release_expired_leases like every other function (0005, 0007).

create function defer_candidate(
  p_candidate_id uuid,
  p_next_attempt_at timestamptz,
  p_reason text,
  p_refund_attempt boolean,
  p_actor text,
  p_now timestamptz default now()
) returns setof discovery_candidates
language plpgsql as $fn$
begin
  perform 1 from transition_candidate(p_candidate_id, 'queued', 'retry_scheduled', p_reason, p_actor, 'investigating', p_now);
  update discovery_candidates c
     set next_attempt_at = p_next_attempt_at,
         last_error      = left(p_reason, 1000),
         lease_until     = null,
         attempts        = case when p_refund_attempt then greatest(0, c.attempts - 1) else c.attempts end
   where c.id = p_candidate_id;
  return query select * from discovery_candidates c where c.id = p_candidate_id;
end;
$fn$;

-- p_next_attempt_at null = retries exhausted -> rejected + retry_exhausted (D5); otherwise back to queued with backoff.
create function schedule_candidate_retry(
  p_candidate_id uuid,
  p_next_attempt_at timestamptz,
  p_last_error text,
  p_actor text,
  p_now timestamptz default now()
) returns setof discovery_candidates
language plpgsql as $fn$
declare
  v_to   text := case when p_next_attempt_at is null then 'rejected' else 'queued' end;
  v_code text := case when p_next_attempt_at is null then 'retry_exhausted' else 'retry_scheduled' end;
  v_reason text := coalesce(p_last_error, case when p_next_attempt_at is null then 'Retries exhausted' else 'Retry scheduled for ' || p_next_attempt_at::text end);
begin
  perform 1 from transition_candidate(p_candidate_id, v_to, v_code, v_reason, p_actor, null, p_now);
  update discovery_candidates c
     set next_attempt_at = p_next_attempt_at,
         last_error      = left(p_last_error, 1000)
   where c.id = p_candidate_id;
  return query select * from discovery_candidates c where c.id = p_candidate_id;
end;
$fn$;

revoke all on function claim_candidates(integer, integer, timestamptz) from public, anon, authenticated;
revoke all on function release_expired_leases(timestamptz) from public, anon, authenticated;
revoke all on function defer_candidate(uuid, timestamptz, text, boolean, text, timestamptz) from public, anon, authenticated;
revoke all on function schedule_candidate_retry(uuid, timestamptz, text, text, timestamptz) from public, anon, authenticated;
grant execute on function claim_candidates(integer, integer, timestamptz) to service_role;
grant execute on function release_expired_leases(timestamptz) to service_role;
grant execute on function defer_candidate(uuid, timestamptz, text, boolean, text, timestamptz) to service_role;
grant execute on function schedule_candidate_retry(uuid, timestamptz, text, text, timestamptz) to service_role;
