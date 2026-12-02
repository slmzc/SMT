-- SMR-M11 — entity labels with provenance, plus an append-only change history.
-- A label is a CLAIM made by a source (manual entry, user import or an external provider). It is never a verified fact.
-- Rows are unique per (chain, address, source, source_id): two sources can disagree about one address and both rows are kept,
-- so a weaker source can never overwrite a stronger one. The application resolves the effective label at read time.
-- `known_entities` (0001) stays the registry of verified infrastructure and is not changed by this migration.

create table if not exists entity_labels (
  id            uuid primary key default gen_random_uuid(),
  chain         text not null check (chain in ('solana','base','ethereum','bnb')),
  address       text not null check (length(address) between 1 and 64),
  category      text not null check (category in (
                  'exchange','bridge','router','lp','treasury','faucet','service',
                  'individual','fund','market_maker','team','other')),
  label         text not null check (length(btrim(label)) between 1 and 80),
  aliases       text[] not null default '{}',
  entity_name   text check (entity_name is null or length(btrim(entity_name)) between 1 and 80),
  source_class  text not null check (source_class in ('manual','import','external')),
  source        text not null check (length(btrim(source)) between 1 and 60),
  source_id     text not null default '' check (length(source_id) <= 120),
  confidence    numeric(4,3) not null check (confidence between 0 and 1),
  observed_at   timestamptz,
  evidence      text check (evidence is null or length(evidence) <= 1000),
  license_note  text check (license_note is null or length(license_note) <= 300),
  status        text not null default 'active' check (status in ('active','retracted')),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (chain, address, source, source_id),
  -- EVM addresses are stored lower-case; Solana addresses are case-sensitive.
  check (chain = 'solana' or address = lower(address))
);
create index if not exists entity_labels_address_idx on entity_labels (chain, address);
create index if not exists entity_labels_source_idx on entity_labels (source);

create table if not exists entity_label_history (
  id          uuid primary key default gen_random_uuid(),
  chain       text not null check (chain in ('solana','base','ethereum','bnb')),
  address     text not null,
  source      text not null,
  source_id   text not null default '',
  action      text not null check (action in ('created','updated','retracted','restored')),
  actor       text not null check (length(btrim(actor)) > 0),
  note        text,
  before      jsonb,
  after       jsonb,
  created_at  timestamptz not null default now(),
  -- A retraction or restore is a user decision and needs an audit note of at least 10 characters.
  check (action not in ('retracted','restored') or (note is not null and length(btrim(note)) >= 10))
);
create index if not exists entity_label_history_address_idx on entity_label_history (chain, address, created_at desc);

-- History is append-only (no foreign key on purpose: deleting a label must not rewrite history).
create or replace function entity_label_history_no_update() returns trigger language plpgsql as $$
begin
  raise exception 'entity_label_history is append-only';
end $$;
drop trigger if exists entity_label_history_no_update on entity_label_history;
create trigger entity_label_history_no_update before update on entity_label_history
  for each row execute function entity_label_history_no_update();

alter table entity_labels enable row level security;
alter table entity_label_history enable row level security;
