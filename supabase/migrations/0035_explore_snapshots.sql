-- Explore: connections, recent trades and Solana earliest buyers of addresses that need not be saved are kept beside the
-- other saved chain reads, so browsing back does not read the chain again.
alter table analysis_snapshots drop constraint if exists analysis_snapshots_kind_check;
alter table analysis_snapshots add constraint analysis_snapshots_kind_check check (kind in ('evm_launch', 'evm_money', 'evm_risk', 'goplus', 'links', 'trades', 'sol_buyers'));
