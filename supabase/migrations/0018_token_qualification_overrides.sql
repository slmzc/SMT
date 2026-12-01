-- SMR-M4: audit-noted manual override of a token's qualification. The computed result is never edited;
-- the override is a separate append-only record (revocation sets revoked_at). A note is mandatory.

create table if not exists token_qualification_overrides (
  id uuid primary key default gen_random_uuid(),
  token_id uuid not null references tokens(id) on delete cascade,
  status text not null check (status in ('pass','fail')),
  note text not null check (char_length(btrim(note)) >= 10),
  computed_status text check (computed_status in ('pass','fail','unknown')),
  created_at timestamptz not null default now(),
  revoked_at timestamptz
);

create index if not exists token_qualification_overrides_token_idx on token_qualification_overrides (token_id, created_at desc);

alter table token_qualification_overrides enable row level security;
