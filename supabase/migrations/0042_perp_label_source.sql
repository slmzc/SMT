-- Where a followed trader's name came from, so an automatic name never replaces the user's and a removed name does not come back.
alter table perp_traders add column if not exists label_source text check (label_source in ('user', 'auto', 'none'));
update perp_traders set label_source = case when label is null then null when source = 'manual' then 'user' else 'auto' end where label_source is null;
