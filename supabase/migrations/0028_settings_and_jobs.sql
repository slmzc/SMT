-- SMR-M14 and operator settings: stored setting overrides with an append-only history, and persisted scheduler state.

-- One row of overrides (only values that differ from defaults). Secrets are never stored here.
create table if not exists app_settings (
  id         boolean primary key default true check (id),
  data       jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
create table if not exists app_settings_history (
  id         uuid primary key default gen_random_uuid(),
  actor      text not null,
  changes    jsonb not null,
  created_at timestamptz not null default now()
);
create or replace function app_settings_history_immutable() returns trigger language plpgsql as $$
begin
  raise exception 'app_settings_history is append-only';
end $$;
create trigger app_settings_history_no_change before update or delete on app_settings_history
  for each row execute function app_settings_history_immutable();

-- Values and history are written together or not at all.
create or replace function save_app_settings(p_data jsonb, p_actor text, p_changes jsonb) returns void language plpgsql as $$
begin
  insert into app_settings (id, data, updated_at) values (true, p_data, now())
    on conflict (id) do update set data = excluded.data, updated_at = excluded.updated_at;
  insert into app_settings_history (actor, changes) values (p_actor, p_changes);
end $$;
revoke all on function save_app_settings(jsonb, text, jsonb) from public, anon, authenticated;
grant execute on function save_app_settings(jsonb, text, jsonb) to service_role;

-- Scheduler: one control row (paused by default) that also holds the single run lease.
create table if not exists job_control (
  id           boolean primary key default true check (id),
  paused       boolean not null default true,
  lease_holder text,
  lease_until  timestamptz
);
insert into job_control (id) values (true) on conflict (id) do nothing;

create table if not exists job_states (
  job_id     text primary key check (length(job_id) > 0),
  data       jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists job_runs (
  id          uuid primary key default gen_random_uuid(),
  job_id      text not null,
  trigger     text not null check (trigger in ('tick','manual')),
  status      text not null default 'running' check (status in ('running','ok','skipped','failed')),
  started_at  timestamptz not null,
  finished_at timestamptz,
  message     text,
  calls_used  integer not null default 0 check (calls_used >= 0)
);
create index if not exists job_runs_started_idx on job_runs (started_at desc);
create index if not exists job_runs_job_idx on job_runs (job_id, started_at desc);

alter table app_settings enable row level security;
alter table app_settings_history enable row level security;
alter table job_control enable row level security;
alter table job_states enable row level security;
alter table job_runs enable row level security;
