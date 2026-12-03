-- GoPlus token reports are stored beside the other saved chain reads.
alter table analysis_snapshots drop constraint if exists analysis_snapshots_kind_check;
alter table analysis_snapshots add constraint analysis_snapshots_kind_check check (kind in ('evm_launch', 'evm_money', 'evm_risk', 'goplus'));
