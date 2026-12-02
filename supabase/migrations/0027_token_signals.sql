-- SMR-M13: consensus signals. Research input only, never a recommendation. At most one ACTIVE signal per mint.
create table if not exists token_signals (
  id             uuid primary key,
  mint           text not null check (length(mint) > 0),
  status         text not null check (status in ('active','expired','withdrawn')),
  level          text not null check (level in ('watch','moderate','strong')),
  confidence     numeric not null check (confidence between 0 and 1),
  -- the full signal, including the underlying wallet evidence and explanation
  data           jsonb not null,
  created_at     timestamptz not null,
  updated_at     timestamptz not null
);
create unique index if not exists token_signals_one_active_idx on token_signals (mint) where status = 'active';
create index if not exists token_signals_updated_idx on token_signals (updated_at desc);
create index if not exists token_signals_mint_idx on token_signals (mint, created_at desc);
alter table token_signals enable row level security;
