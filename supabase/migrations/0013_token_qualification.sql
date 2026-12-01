-- SMR-M4: token qualification results. A qualification is a preliminary screen, never a score or recommendation.

create table if not exists token_qualifications (
  id uuid primary key default gen_random_uuid(),
  token_id uuid not null references tokens(id) on delete cascade,
  version text not null,
  status text not null check (status in ('pass','fail','unknown')),
  checks jsonb not null default '{}'::jsonb,
  reasons jsonb not null default '[]'::jsonb,
  evaluated_at timestamptz not null default now(),
  unique (token_id, version, evaluated_at)
);

create index if not exists token_qualifications_token_idx on token_qualifications (token_id, evaluated_at desc);
create index if not exists token_qualifications_status_idx on token_qualifications (status, evaluated_at desc);

alter table token_qualifications enable row level security;
