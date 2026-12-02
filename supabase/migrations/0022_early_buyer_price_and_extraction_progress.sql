-- SMR-M5 completion: per-buy price + resumable extraction progress.
-- Additive only (0019 is never edited): one nullable column and one new table.

-- CALCULATED execution price of the buy = quote_amount / token_amount in quote_kind per token (see early-buyers.ts).
-- Null when the quote is unpriced or an amount is missing. Rows stored before this migration stay null until re-extracted.
alter table token_early_buyers
  add column if not exists price_per_token numeric check (price_per_token is null or price_per_token > 0);

-- One row per token: where a partial (page-capped / rate-limited / errored) extraction continues.
-- cursor = Helius `before` signature of the next OLDER page; null = start from the newest transaction.
create table if not exists token_extraction_progress (
  token_id uuid primary key references tokens(id) on delete cascade,
  chain text not null,
  mint text not null,
  status text not null check (status in ('in_progress','complete','capped','failed')),
  cursor text,
  pages_fetched_total integer not null default 0 check (pages_fetched_total >= 0),
  transactions_total integer not null default 0 check (transactions_total >= 0),
  runs integer not null default 0 check (runs >= 0),
  consecutive_failures integer not null default 0 check (consecutive_failures >= 0),
  first_activity_at timestamptz,
  launch_reached boolean not null default false,
  last_error text,
  stop_reason text,
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- a finished extraction has nothing to resume; launch is only "reached" by a complete one
  check (status <> 'complete' or cursor is null),
  check (launch_reached = (status = 'complete'))
);

create index if not exists token_extraction_progress_status_idx on token_extraction_progress (status, updated_at);

alter table token_extraction_progress enable row level security;
