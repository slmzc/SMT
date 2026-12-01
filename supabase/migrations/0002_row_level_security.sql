-- SMIA 0002 — deny-by-default access.
-- The web app talks to Postgres ONLY from the server with the service-role key (which bypasses RLS).
-- Browser/anon/authenticated roles get no direct table access until Supabase Auth policies
-- are designed in M13. Enabling RLS with no policies = deny all for non-bypass roles.

alter table wallets                  enable row level security;
alter table wallet_tags              enable row level security;
alter table discovery_sources        enable row level security;
alter table discovery_events         enable row level security;
alter table wallet_scores            enable row level security;
alter table wallet_metrics_snapshots enable row level security;
alter table user_notes               enable row level security;
alter table known_entities           enable row level security;
alter table audit_log                enable row level security;

revoke all on all tables    in schema public from anon, authenticated;
revoke all on all functions in schema public from anon, authenticated;
