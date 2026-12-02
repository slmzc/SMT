-- SMR-M4 completion: priority-first token queue ordering and stored, audited token-qualification thresholds.

-- 1. Queue priority (processing order only; never a quality score). Higher is claimed first.
alter table token_candidate_queue add column if not exists priority smallint not null default 1 check (priority between 0 and 10);
drop index if exists token_candidate_queue_status_idx;
create index if not exists token_candidate_queue_claim_idx on token_candidate_queue (status, priority desc, queued_at);

drop function if exists enqueue_qualified_token(uuid, text, text);
create or replace function enqueue_qualified_token(p_token_id uuid, p_chain text, p_address text, p_priority smallint default 1)
returns table (queued boolean)
language plpgsql
as $$
begin
  insert into token_candidate_queue (token_id, priority)
  values (p_token_id, p_priority)
  on conflict (token_id) do update
    set priority = greatest(token_candidate_queue.priority, excluded.priority),
        status = case when token_candidate_queue.status in ('failed','done') then 'queued' else token_candidate_queue.status end,
        last_error = case when token_candidate_queue.status in ('failed','done') then null else token_candidate_queue.last_error end,
        processed_at = case when token_candidate_queue.status in ('failed','done') then null else token_candidate_queue.processed_at end,
        queued_at = case when token_candidate_queue.status in ('failed','done') then now() else token_candidate_queue.queued_at end;
  return query select true;
end;
$$;

drop function if exists claim_next_token_queue_item();
create or replace function claim_next_token_queue_item()
returns table (
  id uuid, token_id uuid, chain text, address text, status text,
  attempts integer, priority smallint, last_error text, queued_at timestamptz, processed_at timestamptz
)
language sql
as $$
  with claimed as (
    update token_candidate_queue q
    set status = 'processing', attempts = q.attempts + 1
    where q.id = (
      select c.id from token_candidate_queue c
      where c.status = 'queued'
      order by c.priority desc, c.queued_at
      for update skip locked
      limit 1
    )
    returning q.id, q.token_id, q.status, q.attempts, q.priority, q.last_error, q.queued_at, q.processed_at
  )
  select cl.id, cl.token_id, t.chain, t.address, cl.status, cl.attempts, cl.priority, cl.last_error, cl.queued_at, cl.processed_at
  from claimed cl
  join tokens t on t.id = cl.token_id;
$$;

-- 2. Token qualification thresholds: one row of overrides (only values that differ from code defaults) + append-only history.
create table if not exists token_qualification_settings (
  id smallint primary key default 1 check (id = 1),
  overrides jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  updated_by text not null default 'system'
);

create table if not exists token_qualification_settings_history (
  id uuid primary key default gen_random_uuid(),
  overrides jsonb not null,
  actor text not null check (char_length(btrim(actor)) > 0),
  created_at timestamptz not null default now()
);

create or replace function token_qualification_settings_history_immutable() returns trigger language plpgsql as $$
begin
  raise exception 'token_qualification_settings_history is append-only';
end;
$$;
drop trigger if exists token_qualification_settings_history_no_change on token_qualification_settings_history;
create trigger token_qualification_settings_history_no_change
  before update or delete on token_qualification_settings_history
  for each row execute function token_qualification_settings_history_immutable();

alter table token_qualification_settings enable row level security;
alter table token_qualification_settings_history enable row level security;
