-- M4.9i: user-editable qualification (qual-1) rules. Stored on the settings singleton; validated in code
-- (qualificationRulesSchema, strict + hard maxima). '{}' = use the built-in qual-1 defaults.
alter table discovery_settings add column qualification jsonb not null default '{}'::jsonb
  check (jsonb_typeof(qualification) = 'object');
