-- Cached display identity of tokens (symbol, name, logo). Third-party, unverified data; safe to delete and refetch.
create table if not exists token_identities (
  mint       text primary key check (length(mint) > 0),
  symbol     text check (length(symbol) <= 16),
  name       text check (length(name) <= 48),
  logo_url   text check (logo_url is null or logo_url like 'https://%'),
  source     text not null,
  fetched_at timestamptz not null
);
alter table token_identities enable row level security;
