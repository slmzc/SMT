-- SMR-M5a: qualified-token candidate queue. A queued token becomes a discovery target;
-- the existing token scan then extracts early buyers / launch participants / top traders.

create table if not exists token_candidate_queue (
  id uuid primary key default gen_random_uuid(),
  token_id uuid not null references tokens(id) on delete cascade,
  status text not null default 'queued' check (status in ('queued','processing','done','failed')),
  attempts integer not null default 0,
  last_error text,
  queued_at timestamptz not null default now(),
  processed_at timestamptz,
  unique (token_id)
);

create index if not exists token_candidate_queue_status_idx on token_candidate_queue (status, queued_at);

alter table token_candidate_queue enable row level security;

create or replace function enqueue_qualified_token(p_token_id uuid, p_chain text, p_address text)
returns table (queued boolean)
language plpgsql
as $$
begin
  insert into token_candidate_queue (token_id)
  values (p_token_id)
  on conflict (token_id) do update
    set status = case when token_candidate_queue.status in ('failed','done') then 'queued' else token_candidate_queue.status end,
        last_error = case when token_candidate_queue.status in ('failed','done') then null else token_candidate_queue.last_error end,
        processed_at = case when token_candidate_queue.status in ('failed','done') then null else token_candidate_queue.processed_at end,
        queued_at = case when token_candidate_queue.status in ('failed','done') then now() else token_candidate_queue.queued_at end;
  return query select true;
end;
$$;

create or replace function claim_next_token_queue_item()
returns table (
  id uuid, token_id uuid, chain text, address text, status text,
  attempts integer, last_error text, queued_at timestamptz, processed_at timestamptz
)
language sql
as $$
  with claimed as (
    update token_candidate_queue q
    set status = 'processing', attempts = q.attempts + 1
    where q.id = (
      select c.id from token_candidate_queue c
      where c.status = 'queued'
      order by c.queued_at
      for update skip locked
      limit 1
    )
    returning q.id, q.token_id, q.status, q.attempts, q.last_error, q.queued_at, q.processed_at
  )
  select cl.id, cl.token_id, t.chain, t.address, cl.status, cl.attempts, cl.last_error, cl.queued_at, cl.processed_at
  from claimed cl
  join tokens t on t.id = cl.token_id;
$$;
