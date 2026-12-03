-- Last result of on-demand chain reads (EVM early buyers, money trail, contract checks) so pages do not read the chain
-- again on every visit. A cache of third-party data; safe to delete. Removed rows are simply read again on request.
create table if not exists analysis_snapshots (
  kind        text not null check (kind in ('evm_launch','evm_money','evm_risk')),
  chain       text not null check (chain in ('solana','base','ethereum','bnb','robinhood')),
  address     text not null check (length(address) > 0),
  data        jsonb not null,
  observed_at timestamptz not null,
  primary key (kind, chain, address)
);
alter table analysis_snapshots enable row level security;
