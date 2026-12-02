-- Snapshot for the households rehearsal: row counts per table, then each wine's stock.
-- Also one md5 line per table over its rows without household_id, so a changed value shows up.
-- Reads `events` (a table on both schemas), never the stock view. Output is sorted, one line per fact.
select line from (
  select 'count ' || t || ' ' || n as line from (
    select 'members' as t, count(*) as n from public.members
    union all select 'wines', count(*) from public.wines
    union all select 'events', count(*) from public.events
    union all select 'reviews', count(*) from public.reviews
    union all select 'wine_edits', count(*) from public.wine_edits
    union all select 'wishes', count(*) from public.wishes
    union all select 'tastings', count(*) from public.tastings
    union all select 'photo_upload_tokens', count(*) from public.photo_upload_tokens
    union all select 'label_reads', count(*) from public.label_reads
    union all select 'pairing_chats', count(*) from public.pairing_chats
    union all select 'storage.objects', count(*) from storage.objects
  ) c
  union all
  select 'md5 members ' || md5(coalesce(string_agg(r, '|' order by r), '')) from (select ((to_jsonb(t) - 'household_id')::text) as r from public.members t) q union all
  select 'md5 wines ' || md5(coalesce(string_agg(r, '|' order by r), '')) from (select ((to_jsonb(t) - 'household_id')::text) as r from public.wines t) q union all
  select 'md5 events ' || md5(coalesce(string_agg(r, '|' order by r), '')) from (select ((to_jsonb(t) - 'household_id')::text) as r from public.events t) q union all
  select 'md5 reviews ' || md5(coalesce(string_agg(r, '|' order by r), '')) from (select ((to_jsonb(t) - 'household_id')::text) as r from public.reviews t) q union all
  select 'md5 wine_edits ' || md5(coalesce(string_agg(r, '|' order by r), '')) from (select ((to_jsonb(t) - 'household_id')::text) as r from public.wine_edits t) q union all
  select 'md5 wishes ' || md5(coalesce(string_agg(r, '|' order by r), '')) from (select ((to_jsonb(t) - 'household_id')::text) as r from public.wishes t) q union all
  select 'md5 tastings ' || md5(coalesce(string_agg(r, '|' order by r), '')) from (select ((to_jsonb(t) - 'household_id')::text) as r from public.tastings t) q union all
  select 'md5 photo_upload_tokens ' || md5(coalesce(string_agg(r, '|' order by r), '')) from (select ((to_jsonb(t) - 'household_id')::text) as r from public.photo_upload_tokens t) q union all
  select 'md5 label_reads ' || md5(coalesce(string_agg(r, '|' order by r), '')) from (select ((to_jsonb(t) - 'household_id')::text) as r from public.label_reads t) q union all
  select 'md5 pairing_chats ' || md5(coalesce(string_agg(r, '|' order by r), '')) from (select ((to_jsonb(t) - 'household_id')::text) as r from public.pairing_chats t) q union all
  select 'md5 storage.objects ' || md5(coalesce(string_agg(r, '|' order by r), '')) from (select ((to_jsonb(t) - 'household_id')::text) as r from storage.objects t) q
  union all
  select 'stock ' || w.id || ' ' || coalesce(sum(e.qty_delta) filter (where e.undone_at is null), 0)
  from public.wines w left join public.events e on e.wine_id = w.id
  group by w.id
) s
order by line;
