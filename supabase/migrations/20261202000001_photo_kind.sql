-- Photo kind ('web' product shot or the member's 'own' picture), removing and restoring a photo,
-- a daily counter for web-photo fetches, and whole years for the drinking window.

alter table public.wines
  add column label_photo_kind text check (label_photo_kind in ('web', 'own'));

-- ---------------------------------------------------------------- set_label_photo (service role)
drop function public.set_label_photo(uuid, text, uuid);

-- With p_only_if_empty the photo is stored only when the wine has none, and the answer says whether it was.
create function public.set_label_photo(p_wine_id uuid, p_path text, p_member_id uuid, p_kind text default null,
                                       p_only_if_empty boolean default false)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_old text;
begin
  select label_photo_path into v_old from public.wines where id = p_wine_id for update;
  if not found then
    raise exception 'wine_not_found' using errcode = 'P0001';
  end if;
  if coalesce(p_only_if_empty, false) and v_old is not null then
    return false;
  end if;
  update public.wines set label_photo_path = p_path, label_photo_kind = p_kind where id = p_wine_id;
  insert into public.wine_edits (wine_id, member_id, field, old_value, new_value)
  values (p_wine_id, p_member_id, 'label_photo_path', to_jsonb(v_old), to_jsonb(p_path));
  return true;
end $$;

revoke all on function public.set_label_photo(uuid, text, uuid, text, boolean) from public, anon, authenticated;
grant execute on function public.set_label_photo(uuid, text, uuid, text, boolean) to service_role;

-- ---------------------------------------------------------------- clear / restore (members)
-- Removes the photo from the wine. The stored file stays, so it can be put back.
create function public.clear_label_photo(p_wine_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid := private.current_member_id();
  v_path text;
  v_kind text;
begin
  select label_photo_path, label_photo_kind into v_path, v_kind
  from public.wines where id = p_wine_id for update;
  if not found then
    raise exception 'wine_not_found' using errcode = 'P0001';
  end if;
  update public.wines set label_photo_path = null, label_photo_kind = null where id = p_wine_id;
  insert into public.wine_edits (wine_id, member_id, field, old_value, new_value)
  values (p_wine_id, v_member, 'label_photo_path', to_jsonb(v_path), 'null'::jsonb);
  return jsonb_build_object('path', v_path, 'kind', v_kind);
end $$;

-- Puts back a photo this wine has had before: the path must be in the wine's own edit history.
-- (A file name is not proof: a photo that came with a merged duplicate is named after the duplicate.)
create function public.restore_label_photo(p_wine_id uuid, p_path text, p_kind text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid := private.current_member_id();
  v_old text;
begin
  if p_kind is not null and p_kind not in ('web', 'own') then
    raise exception 'invalid_value' using errcode = 'P0001', detail = 'kind';
  end if;
  select label_photo_path into v_old from public.wines where id = p_wine_id for update;
  if not found then
    raise exception 'wine_not_found' using errcode = 'P0001';
  end if;
  if p_path is null or not exists (
       select 1 from public.wine_edits e
       where e.wine_id = p_wine_id and e.field = 'label_photo_path'
         and (e.old_value = to_jsonb(p_path) or e.new_value = to_jsonb(p_path))) then
    raise exception 'invalid_value' using errcode = 'P0001', detail = 'path';
  end if;
  update public.wines set label_photo_path = p_path, label_photo_kind = p_kind where id = p_wine_id;
  insert into public.wine_edits (wine_id, member_id, field, old_value, new_value)
  values (p_wine_id, v_member, 'label_photo_path', to_jsonb(v_old), to_jsonb(p_path));
end $$;

revoke all on function public.clear_label_photo(uuid) from public, anon;
revoke all on function public.restore_label_photo(uuid, text, text) from public, anon;
grant execute on function public.clear_label_photo(uuid) to authenticated;
grant execute on function public.restore_label_photo(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------- merge_wines (+ the photo's kind)
-- Unchanged except that the duplicate's photo comes with its kind.
create or replace function public.merge_wines(p_duplicate_id uuid, p_target_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid := private.current_member_id();
  v_count int;
begin
  if p_duplicate_id is null or p_target_id is null or p_duplicate_id = p_target_id then
    raise exception 'invalid_merge' using errcode = 'P0001';
  end if;
  -- Lock both rows in a stable order.
  perform 1 from public.wines where id in (p_duplicate_id, p_target_id) order by id for update;
  select count(*) into v_count from public.wines where id in (p_duplicate_id, p_target_id);
  if v_count < 2 then
    raise exception 'wine_not_found' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.wines where id in (p_duplicate_id, p_target_id) and merged_into is not null) then
    raise exception 'invalid_merge' using errcode = 'P0001';
  end if;

  update public.events set wine_id = p_target_id where wine_id = p_duplicate_id;
  update public.reviews r set wine_id = p_target_id
  where r.wine_id = p_duplicate_id
    and (r.event_id is not null
         or not exists (select 1 from public.reviews t
                        where t.wine_id = p_target_id and t.member_id = r.member_id and t.event_id is null));
  update public.wines t set label_photo_path = d.label_photo_path, label_photo_kind = d.label_photo_kind
  from public.wines d
  where t.id = p_target_id and d.id = p_duplicate_id and t.label_photo_path is null;
  update public.wines set merged_into = p_target_id where id = p_duplicate_id;
  insert into public.wine_edits (wine_id, member_id, field, old_value, new_value)
  values (p_duplicate_id, v_member, 'merged_into', 'null'::jsonb, to_jsonb(p_target_id));

  return jsonb_build_object('target_id', p_target_id, 'in_stock', private.stock_of(p_target_id));
end $$;

-- ---------------------------------------------------------------- list_wines (+ label_photo_kind)
drop function public.list_wines(boolean);

create function public.list_wines(p_include_finished boolean default false)
returns table (wine_id uuid, producer text, name text, vintage int, color text, country text,
               region text, appellation text, in_stock int, specs_verified boolean,
               label_photo_path text, label_photo_kind text, last_purchase_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.current_member_id();
  return query
    select w.id, w.producer, w.name, w.vintage, w.color, w.country, w.region, w.appellation,
           s.in_stock, w.specs_verified, w.label_photo_path, w.label_photo_kind,
           (select max(e.occurred_at) from public.events e
             where e.wine_id = w.id and e.type = 'purchase' and e.undone_at is null)
    from public.wines w
    join public.wine_stock s on s.wine_id = w.id
    where w.merged_into is null
      and not private.is_withdrawn(w.id)
      and (coalesce(p_include_finished, false) or s.in_stock > 0)
    order by w.producer, w.name, w.vintage;
end $$;

revoke all on function public.list_wines(boolean) from public, anon;
grant execute on function public.list_wines(boolean) to authenticated;

-- ---------------------------------------------------------------- web-photo fetch counter
alter table public.label_reads add column photo_fetches int not null default 0;

-- Counts one web-photo fetch for the caller today (UTC) and returns the new count.
-- Raises fetch_limit (and does not increment) once the day's 30 fetches are used.
create function public.count_photo_fetch() returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid := private.current_member_id();
  v_day date := (now() at time zone 'utc')::date;
  v_count int;
begin
  insert into public.label_reads (member_id, day) values (v_member, v_day)
  on conflict (member_id, day) do nothing;
  select photo_fetches into v_count from public.label_reads
  where member_id = v_member and day = v_day for update;
  if v_count >= 30 then
    raise exception 'fetch_limit' using errcode = 'P0001';
  end if;
  update public.label_reads set photo_fetches = photo_fetches + 1
  where member_id = v_member and day = v_day
  returning photo_fetches into v_count;
  return v_count;
end $$;

revoke all on function public.count_photo_fetch() from public, anon;
grant execute on function public.count_photo_fetch() to authenticated;

-- ---------------------------------------------------------------- whole years for the drinking window
create or replace function private.check_wine_values(p jsonb) returns void
language plpgsql immutable set search_path = '' as $$
declare
  v_key text;
  v_val jsonb;
  v_ok boolean;
begin
  for v_key, v_val in select key, value from jsonb_each(p) loop
    v_ok := case v_key
      when 'producer' then jsonb_typeof(v_val) = 'string' and length(trim(v_val #>> '{}')) > 0
      when 'color' then true -- checked separately (invalid_color)
      when 'name' then jsonb_typeof(v_val) in ('string', 'null')
      when 'vintage' then jsonb_typeof(v_val) = 'null'
                          or (jsonb_typeof(v_val) = 'number' and (v_val #>> '{}')::numeric = trunc((v_val #>> '{}')::numeric))
      when 'abv' then jsonb_typeof(v_val) = 'null'
                      or (jsonb_typeof(v_val) = 'number' and (v_val #>> '{}')::numeric between 0 and 25)
      when 'drink_from' then jsonb_typeof(v_val) = 'null'
                             or (jsonb_typeof(v_val) = 'number' and (v_val #>> '{}')::numeric between 1900 and 2200
                                 and (v_val #>> '{}')::numeric = trunc((v_val #>> '{}')::numeric))
      when 'drink_until' then jsonb_typeof(v_val) = 'null'
                              or (jsonb_typeof(v_val) = 'number' and (v_val #>> '{}')::numeric between 1900 and 2200
                                  and (v_val #>> '{}')::numeric = trunc((v_val #>> '{}')::numeric))
      when 'grapes' then jsonb_typeof(v_val) = 'array'
      when 'pairings' then jsonb_typeof(v_val) = 'array'
                           and not exists (select 1 from jsonb_array_elements(v_val) e where jsonb_typeof(e) <> 'string')
      when 'ref_price' then jsonb_typeof(v_val) = 'null'
                            or (jsonb_typeof(v_val) = 'number' and (v_val #>> '{}')::numeric between 0 and 99999999)
      when 'ref_price_source' then jsonb_typeof(v_val) = 'null' or v_val #>> '{}' in ('alko', 'tallink_silja')
      when 'ref_price_checked_at' then jsonb_typeof(v_val) = 'null'
                                       or (jsonb_typeof(v_val) = 'string' and private.is_iso_date(v_val #>> '{}'))
      when 'specs_verified' then jsonb_typeof(v_val) = 'boolean'
      else jsonb_typeof(v_val) in ('string', 'null') -- country, region, appellation, style, description
    end;
    if not coalesce(v_ok, false) then
      raise exception 'invalid_value' using errcode = 'P0001', detail = v_key;
    end if;
  end loop;
end $$;

revoke all on function private.check_wine_values(jsonb) from public;
