-- Adds Robinhood Chain (EVM, chain id 4663) to every table that lists the allowed chains.
do $$
declare t text;
begin
  foreach t in array array[
    'wallets','known_entities','wallet_relationships','discovery_rejections','discovery_targets',
    'tokens','entity_labels','entity_label_history','wallet_cluster_feedback'
  ] loop
    execute format('alter table %I drop constraint if exists %I', t, t || '_chain_check');
    execute format('alter table %I add constraint %I check (chain in (''solana'',''base'',''ethereum'',''bnb'',''robinhood''))', t, t || '_chain_check');
  end loop;
end $$;
