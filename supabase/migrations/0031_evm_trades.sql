-- SMR 0031 — EVM wallet trades: 'NATIVE' is the coin of the wallet's own chain (ETH or BNB), kept apart from SOL.
-- Plain DDL only, safe to paste into the Supabase SQL Editor.

alter table wallet_trades drop constraint wallet_trades_quote_kind_check;
alter table wallet_trades add constraint wallet_trades_quote_kind_check check (quote_kind in ('SOL','USD','NATIVE','OTHER'));
