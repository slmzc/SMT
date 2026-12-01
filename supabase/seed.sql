-- Only non-sensitive reference rows. No synthetic wallets are ever seeded into a real database.
insert into discovery_sources (id, label) values
  ('manual', 'Manually added by a user'),
  ('seed-list', 'Imported seed list')
on conflict (id) do nothing;
