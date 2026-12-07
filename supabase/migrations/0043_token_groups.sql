-- Token groups: unify the same coin across multiple chains.
-- A group ties together token records that the user considers "the same coin" on different networks.
-- Group detection can be automatic (verified-coin family match, same-address on EVM) or manual.

create table if not exists token_groups (
  id          uuid primary key default gen_random_uuid(),
  symbol      text not null,
  name        text,
  logo_url    text,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- Add group_id FK to tokens. Nullable: not every token is part of a group.
alter table tokens add column if not exists group_id uuid references token_groups(id) on delete set null;

create index if not exists idx_tokens_group_id on tokens(group_id) where group_id is not null;
