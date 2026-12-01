-- SMR-M7 — wallet qualification lifecycle with an append-only audit history.
-- States follow the SMR 2.0 spec: discovered, investigating, emerging, qualified, elite, watch, rejected, excluded.
-- A wallet without a row here is treated as 'discovered' by the application. `wallets.status` (active/archived/excluded) is a
-- separate record-keeping flag and is not changed by this migration.

create table if not exists wallet_lifecycle (
  wallet_id  uuid primary key references wallets(id) on delete cascade,
  state      text not null default 'discovered'
             check (state in ('discovered','investigating','emerging','qualified','elite','watch','rejected','excluded')),
  -- true after a manual override: automated re-evaluation does not move a pinned wallet.
  pinned     boolean not null default false,
  since      timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists wallet_lifecycle_state_idx on wallet_lifecycle (state);

create table if not exists wallet_lifecycle_history (
  id            uuid primary key default gen_random_uuid(),
  wallet_id     uuid not null references wallets(id) on delete cascade,
  from_state    text check (from_state is null or from_state in ('discovered','investigating','emerging','qualified','elite','watch','rejected','excluded')),
  to_state      text not null check (to_state in ('discovered','investigating','emerging','qualified','elite','watch','rejected','excluded')),
  actor         text not null,
  reason_code   text not null check (reason_code in (
                  'first_evaluation','promoted_score_and_evidence','demoted_score_below_hysteresis','demoted_evidence_gate',
                  'demoted_to_watch','recovered_from_watch','rejected_low_score_sufficient_sample','manual_override','override_cleared')),
  note          text,
  score_version text,
  score         numeric(5,2) check (score is null or score between 0 and 100),
  confidence    numeric(4,3) check (confidence is null or confidence between 0 and 1),
  created_at    timestamptz not null default now(),
  -- A manual action must be a user action with an audit note of at least 10 characters.
  check (reason_code not in ('manual_override','override_cleared')
         or (actor = 'user' or actor like 'user:%') and note is not null and length(btrim(note)) >= 10),
  -- Automation is never recorded as a user.
  check (reason_code in ('manual_override','override_cleared') or actor = 'system')
);
create index if not exists wallet_lifecycle_history_wallet_idx on wallet_lifecycle_history (wallet_id, created_at desc);

-- History is append-only: rows can be inserted (and removed only by the wallet's ON DELETE CASCADE), never edited.
create or replace function wallet_lifecycle_history_no_update() returns trigger language plpgsql as $$
begin
  raise exception 'wallet_lifecycle_history is append-only';
end $$;
drop trigger if exists wallet_lifecycle_history_no_update on wallet_lifecycle_history;
create trigger wallet_lifecycle_history_no_update before update on wallet_lifecycle_history
  for each row execute function wallet_lifecycle_history_no_update();

alter table wallet_lifecycle enable row level security;
alter table wallet_lifecycle_history enable row level security;
