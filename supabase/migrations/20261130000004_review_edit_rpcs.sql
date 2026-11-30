-- Per-person reviews, logged wine edits, merging duplicates.

-- ---------------------------------------------------------------- review_wine
create or replace function public.review_wine(
  p_wine_id uuid,
  p_rating int default null,
  p_note text default null,
  p_event_id uuid default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid := private.current_member_id();
  v_event uuid := p_event_id;
  v_note text := nullif(trim(p_note), '');
  v_review uuid;
begin
  perform private.check_rating(p_rating);
  if p_rating is null and v_note is null then
    raise exception 'invalid_rating' using errcode = 'P0001';
  end if;
  perform private.lock_wine(p_wine_id);

  if v_event is null then
    select id into v_event from public.events
    where wine_id = p_wine_id and type = 'consume' and undone_at is null
    order by created_at desc, id desc limit 1;
  elsif not exists (select 1 from public.events
                    where id = v_event and wine_id = p_wine_id and type = 'consume') then
    raise exception 'wine_not_found' using errcode = 'P0001';
  end if;

  if v_event is not null then
    insert into public.reviews (wine_id, member_id, event_id, rating, note)
    values (p_wine_id, v_member, v_event, p_rating, v_note)
    on conflict (event_id, member_id) where event_id is not null do update
      set rating = coalesce(excluded.rating, public.reviews.rating),
          note = coalesce(excluded.note, public.reviews.note),
          updated_at = now()
    returning id into v_review;
  else
    insert into public.reviews (wine_id, member_id, event_id, rating, note)
    values (p_wine_id, v_member, null, p_rating, v_note)
    on conflict (wine_id, member_id) where event_id is null do update
      set rating = coalesce(excluded.rating, public.reviews.rating),
          note = coalesce(excluded.note, public.reviews.note),
          updated_at = now()
    returning id into v_review;
  end if;
  return jsonb_build_object('review_id', v_review, 'event_id', v_event);
end $$;

-- ---------------------------------------------------------------- update_wine
create or replace function public.update_wine(p_wine_id uuid, p_changes jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid := private.current_member_id();
  v_allowed text[] := array['producer', 'name', 'vintage', 'color', 'country', 'region', 'appellation',
                            'grapes', 'abv', 'style', 'drink_from', 'drink_until', 'pairings', 'description',
                            'specs_verified'];
  v_key text;
  v_old public.wines;
  v_new public.wines;
  v_after public.wines;
  v_changed text[] := '{}';
begin
  if p_changes is null or jsonb_typeof(p_changes) <> 'object' then
    raise exception 'missing_field' using errcode = 'P0001';
  end if;
  for v_key in select jsonb_object_keys(p_changes) loop
    if not v_key = any (v_allowed) then
      raise exception 'unknown_field' using errcode = 'P0001', detail = v_key;
    end if;
  end loop;
  if p_changes ? 'color' and not (p_changes->>'color') = any (array['red', 'white', 'rosé', 'sparkling', 'sweet', 'orange']) then
    raise exception 'invalid_color' using errcode = 'P0001';
  end if;
  if (p_changes ? 'producer' and private.blank(p_changes->>'producer')) then
    raise exception 'missing_field' using errcode = 'P0001';
  end if;

  perform private.lock_wine(p_wine_id);
  select * into v_old from public.wines where id = p_wine_id;
  v_new := jsonb_populate_record(v_old, p_changes);

  begin
    update public.wines set
      producer = trim(v_new.producer), name = coalesce(v_new.name, ''), vintage = v_new.vintage,
      color = v_new.color, country = v_new.country, region = v_new.region, appellation = v_new.appellation,
      grapes = coalesce(v_new.grapes, '[]'::jsonb), abv = v_new.abv, style = v_new.style,
      drink_from = v_new.drink_from, drink_until = v_new.drink_until,
      pairings = coalesce(v_new.pairings, '{}'), description = v_new.description,
      specs_verified = coalesce(v_new.specs_verified, false)
    where id = p_wine_id
    returning * into v_after;
  exception when unique_violation then
    raise exception 'exact_duplicate' using errcode = 'P0001';
  end;

  for v_key in select jsonb_object_keys(p_changes) loop
    if (to_jsonb(v_old)->v_key) is distinct from (to_jsonb(v_after)->v_key) then
      insert into public.wine_edits (wine_id, member_id, field, old_value, new_value)
      values (p_wine_id, v_member, v_key, to_jsonb(v_old)->v_key, to_jsonb(v_after)->v_key);
      v_changed := v_changed || v_key;
    end if;
  end loop;

  return jsonb_build_object('changed', to_jsonb(v_changed));
end $$;

-- ---------------------------------------------------------------- merge_wines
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
  update public.wines t set label_photo_path = d.label_photo_path
  from public.wines d
  where t.id = p_target_id and d.id = p_duplicate_id and t.label_photo_path is null;
  update public.wines set merged_into = p_target_id where id = p_duplicate_id;
  insert into public.wine_edits (wine_id, member_id, field, old_value, new_value)
  values (p_duplicate_id, v_member, 'merged_into', 'null'::jsonb, to_jsonb(p_target_id));

  return jsonb_build_object('target_id', p_target_id, 'in_stock', private.stock_of(p_target_id));
end $$;

-- ---------------------------------------------------------------- grants
revoke all on function public.review_wine(uuid, int, text, uuid) from public, anon;
revoke all on function public.update_wine(uuid, jsonb) from public, anon;
revoke all on function public.merge_wines(uuid, uuid) from public, anon;
grant execute on function public.review_wine(uuid, int, text, uuid) to authenticated;
grant execute on function public.update_wine(uuid, jsonb) to authenticated;
grant execute on function public.merge_wines(uuid, uuid) to authenticated;
