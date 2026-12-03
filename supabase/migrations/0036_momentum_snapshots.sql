-- Trending: one remembered list per chain of tokens first noticed starting to move.
alter table analysis_snapshots drop constraint if exists analysis_snapshots_kind_check;
alter table analysis_snapshots add constraint analysis_snapshots_kind_check check (kind in ('evm_launch', 'evm_money', 'evm_risk', 'goplus', 'links', 'trades', 'sol_buyers', 'momentum'));
