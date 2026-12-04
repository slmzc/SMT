-- Where else a coin trades (other networks, price, liquidity), read on request and kept beside the other saved chain reads.
alter table analysis_snapshots drop constraint if exists analysis_snapshots_kind_check;
alter table analysis_snapshots add constraint analysis_snapshots_kind_check check (kind in ('evm_launch', 'evm_money', 'evm_risk', 'goplus', 'links', 'trades', 'sol_buyers', 'momentum', 'holders', 'cross_chain'));
