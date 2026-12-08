-- AI Auto-Capture: stores automated data capture jobs and their results.
-- Each source defines what to capture (on-chain data, market data, social feeds).
-- Captures store the fetched + analyzed results.

create table if not exists ai_capture_sources (
  id            uuid primary key default gen_random_uuid(),
  name          text not null,
  source_type   text not null check (source_type in ('on_chain', 'market', 'social', 'news', 'custom')),
  config        jsonb not null default '{}',
  schedule_cron text,            -- e.g. '*/15 * * * *' for every 15 min
  enabled       boolean not null default false,
  last_run_at   timestamptz,
  next_run_at   timestamptz,
  created_at    timestamptz not null default now()
);

create table if not exists ai_captures (
  id            uuid primary key default gen_random_uuid(),
  source_id     uuid not null references ai_capture_sources(id) on delete cascade,
  captured_at   timestamptz not null default now(),
  raw_data      jsonb not null default '{}',
  ai_summary    text,
  ai_tags       text[] not null default '{}',
  ai_score      real check (ai_score is null or (ai_score >= 0 and ai_score <= 1)),
  status        text not null default 'pending' check (status in ('pending', 'analyzed', 'dismissed', 'starred')),
  metadata      jsonb not null default '{}'
);

create index if not exists idx_ai_captures_source on ai_captures(source_id);
create index if not exists idx_ai_captures_status on ai_captures(status);
create index if not exists idx_ai_captures_time on ai_captures(captured_at desc);
create index if not exists idx_ai_capture_sources_enabled on ai_capture_sources(enabled) where enabled;
