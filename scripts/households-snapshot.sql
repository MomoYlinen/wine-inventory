-- Snapshot for the households rehearsal: row counts per table, then each wine's stock.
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
  select 'stock ' || w.id || ' ' || coalesce(sum(e.qty_delta) filter (where e.undone_at is null), 0)
  from public.wines w left join public.events e on e.wine_id = w.id
  group by w.id
) s
order by line;
