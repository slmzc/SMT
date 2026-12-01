-- SMR-M5b: per-token extraction observations. Every scan keeps an auditable outcome snapshot.

create table if not exists token_scan_observations (
  id uuid primary key default gen_random_uuid(),
  token_id uuid not null references tokens(id) on delete cascade,
  queue_item_id uuid references token_candidate_queue(id) on delete set null,
  chain text not null,
  mint text not null,
  pages_fetched integer not null default 0,
  transactions_fetched integer not null default 0,
  reached_end boolean not null default false,
  launch_reached boolean not null default false,
  rate_limited boolean not null default false,
  candidates_created integer not null default 0,
  api_calls integer not null default 0,
  source_stats jsonb not null default '[]'::jsonb,
  notes jsonb not null default '[]'::jsonb,
  scanned_at timestamptz not null default now()
);

create index if not exists token_scan_observations_token_idx on token_scan_observations (token_id, scanned_at desc);

alter table token_scan_observations enable row level security;
