-- SMIA 0010 — M4 hardening (v0.4.2). Forward-only: never edit once applied.
-- 1) Config changes and their audit rows are written in ONE transaction (before: change first, audit second).
-- 2) transition_candidate enforces the user-only moves in SQL too (before: only the TypeScript layer did).
-- 3) discovery_targets.holders_scanned_at: the holder scan rotates through targets without delaying token scans.

alter table discovery_targets add column holders_scanned_at timestamptz;

create function apply_discovery_settings_update(p_actor text, p_update jsonb, p_events jsonb, p_now timestamptz default now())
returns setof discovery_settings
language plpgsql as $fn$
declare
  e jsonb;
begin
  update discovery_settings s
     set enabled       = case when p_update ? 'enabled' then (p_update->>'enabled')::boolean else s.enabled end,
         paused_at     = case when p_update ? 'paused_at' then (p_update->>'paused_at')::timestamptz else s.paused_at end,
         qualification = case when p_update ? 'qualification' then p_update->'qualification' else s.qualification end,
         updated_at    = p_now,
         updated_by    = p_actor
   where s.id;
  for e in select * from jsonb_array_elements(coalesce(p_events, '[]'::jsonb)) loop
    insert into audit_log (actor, action, entity_type, entity_id, detail)
    values (p_actor, e->>'action', 'discovery', coalesce(e->>'entity_id', 'settings'), coalesce(e->'detail', '{}'::jsonb));
  end loop;
  return query select * from discovery_settings where id;
end;
$fn$;

create function apply_discovery_source_update(p_actor text, p_id text, p_update jsonb, p_events jsonb)
returns setof discovery_sources
language plpgsql as $fn$
declare
  e jsonb;
begin
  update discovery_sources s
     set enabled = case when p_update ? 'enabled' then (p_update->>'enabled')::boolean else s.enabled end,
         config  = case when p_update ? 'config' then p_update->'config' else s.config end
   where s.id = p_id;
  if not found then
    raise exception 'unknown_source: %', p_id;
  end if;
  for e in select * from jsonb_array_elements(coalesce(p_events, '[]'::jsonb)) loop
    insert into audit_log (actor, action, entity_type, entity_id, detail)
    values (p_actor, e->>'action', 'discovery', p_id, coalesce(e->'detail', '{}'::jsonb));
  end loop;
  return query select * from discovery_sources s where s.id = p_id;
end;
$fn$;

-- Same body as 0005 plus: archived -> new and qualified -> investigating are explicit user actions only.
create or replace function transition_candidate(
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
  if (v_from, p_to) in (('archived','new'), ('qualified','investigating'))
     and not (p_actor = 'user' or p_actor like 'user:%') then
    raise exception 'user_action_required: % -> % needs an explicit user action', v_from, p_to;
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

revoke all on function apply_discovery_settings_update(text, jsonb, jsonb, timestamptz) from public, anon, authenticated;
revoke all on function apply_discovery_source_update(text, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function apply_discovery_settings_update(text, jsonb, jsonb, timestamptz) to service_role;
grant execute on function apply_discovery_source_update(text, text, jsonb, jsonb) to service_role;
