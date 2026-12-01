-- M4.8: discovery runs, atomic provider-budget reservation, automation settings.
-- Forward-only. Does not touch 0001-0006.

-- ---- discovery_runs ---------------------------------------------------------------------------------------------------
create table discovery_runs (
  id               uuid primary key default gen_random_uuid(),
  trigger          text not null check (trigger in ('manual', 'tick')),
  status           text not null default 'running' check (status in ('running', 'complete', 'partial', 'failed')),
  actor            text not null,
  started_at       timestamptz not null default now(),
  finished_at      timestamptz,
  source_stats     jsonb not null default '[]'::jsonb,   -- per-source outcome + counts
  api_calls        integer not null default 0 check (api_calls >= 0),
  errors           jsonb not null default '[]'::jsonb,
  partial_reasons  jsonb not null default '[]'::jsonb,
  check ((status = 'running') = (finished_at is null))
);
create index discovery_runs_started_idx on discovery_runs (started_at desc);

-- Only ONE run may be 'running' at a time (the constant expression makes every running row collide).
create unique index discovery_runs_one_running on discovery_runs ((true)) where status = 'running';

-- Starts a run, or returns zero rows when another run holds the lock. A lock older than p_stale_seconds
-- (default 15 minutes) is considered dead: it is closed as 'failed' (stale_lock) first.
create function start_discovery_run(p_trigger text, p_actor text, p_now timestamptz default now(), p_stale_seconds integer default 900)
returns setof discovery_runs
language plpgsql
as $$
begin
  update discovery_runs
     set status = 'failed',
         finished_at = p_now,
         errors = errors || jsonb_build_array(jsonb_build_object('code', 'stale_lock', 'message', 'Run exceeded the stale-lock timeout and was closed.'))
   where status = 'running'
     and started_at <= p_now - make_interval(secs => p_stale_seconds);
  begin
    return query
      insert into discovery_runs (trigger, actor, started_at) values (p_trigger, p_actor, p_now) returning *;
  exception when unique_violation then
    return;
  end;
end;
$$;

-- ---- atomic provider budget -------------------------------------------------------------------------------------------
-- M3's read-then-add pattern could overshoot under concurrency. This locks the usage row, grants at most the
-- remaining budget (p_cap - used) and adds it in one statement. Never grants a negative number.
create function reserve_provider_usage(p_provider text, p_day date, p_calls integer, p_cap integer)
returns table (out_granted integer, out_used integer)
language plpgsql
as $$
declare
  v_cur integer;
  v_grant integer;
begin
  insert into provider_usage (provider, day, calls) values (p_provider, p_day, 0) on conflict (provider, day) do nothing;
  select calls into v_cur from provider_usage where provider = p_provider and day = p_day for update;
  v_grant := greatest(0, least(greatest(p_calls, 0), p_cap - v_cur));
  update provider_usage set calls = calls + v_grant, updated_at = now() where provider = p_provider and day = p_day;
  return query select v_grant, v_cur + v_grant;
end;
$$;

-- Gives back an unused reservation (never below zero).
create function release_provider_usage(p_provider text, p_day date, p_calls integer)
returns integer
language sql
as $$
  update provider_usage set calls = greatest(0, calls - greatest(p_calls, 0)), updated_at = now()
   where provider = p_provider and day = p_day
  returning calls;
$$;

-- ---- discovery_settings (singleton) -----------------------------------------------------------------------------------
create table discovery_settings (
  id          boolean primary key default true check (id),
  enabled     boolean not null default false,       -- automation (tick) is OFF until a user turns it on
  paused_at   timestamptz,                          -- emergency stop: set = tick returns immediately, running run stops
  updated_at  timestamptz not null default now(),
  updated_by  text
);
insert into discovery_settings (id) values (true);

-- ---- deny-by-default (same pattern as 0002/0004/0005/0006) -------------------------------------------------------------
alter table discovery_runs enable row level security;
alter table discovery_settings enable row level security;
revoke all on discovery_runs, discovery_settings from anon, authenticated;
grant all on discovery_runs, discovery_settings to service_role;
revoke all on function start_discovery_run(text, text, timestamptz, integer) from public, anon, authenticated;
revoke all on function reserve_provider_usage(text, date, integer, integer) from public, anon, authenticated;
revoke all on function release_provider_usage(text, date, integer) from public, anon, authenticated;
grant execute on function start_discovery_run(text, text, timestamptz, integer) to service_role;
grant execute on function reserve_provider_usage(text, date, integer, integer) to service_role;
grant execute on function release_provider_usage(text, date, integer) to service_role;
