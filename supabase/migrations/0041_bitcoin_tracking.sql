-- Bitcoin wallets the user follows by name, the transactions seen on them (inflow / outflow), and their balance over time.
-- Public chain data, observed through a block explorer API. Nothing here says who owns an address except what the user wrote.
create table if not exists btc_wallets (
  address         text primary key check (length(address) between 14 and 90),
  label           text not null check (length(label) between 1 and 60),
  category        text not null check (category in ('whale', 'institution', 'exchange', 'miner', 'personal', 'other')),
  active          boolean not null default true,
  added_at        timestamptz not null default now(),
  last_checked_at timestamptz,
  last_error      text,
  balance_sats    bigint,
  tx_count        bigint,
  baseline_done   boolean not null default false
);

create table if not exists btc_txs (
  address            text not null references btc_wallets(address) on delete cascade,
  txid               text not null check (txid ~ '^[0-9a-f]{64}$'),
  confirmed          boolean not null,
  block_height       bigint,
  block_time         bigint,
  in_sats            bigint not null,
  out_sats           bigint not null,
  net_sats           bigint not null,
  direction          text not null check (direction in ('in', 'out', 'self')),
  fee_sats           bigint,
  counterparties     jsonb not null default '[]',
  counterparty_count integer not null default 0,
  batch              boolean not null default false,
  first_seen_at      timestamptz not null,
  btc_usd            numeric,
  is_new             boolean not null default false,
  notified_at        timestamptz,
  primary key (address, txid)
);
create index if not exists btc_txs_seen on btc_txs (first_seen_at desc);
create index if not exists btc_txs_time on btc_txs (address, block_time desc);

create table if not exists btc_balances (
  address      text not null references btc_wallets(address) on delete cascade,
  observed_at  timestamptz not null,
  balance_sats bigint not null,
  btc_usd      numeric,
  primary key (address, observed_at)
);

alter table btc_wallets enable row level security;
alter table btc_txs enable row level security;
alter table btc_balances enable row level security;
