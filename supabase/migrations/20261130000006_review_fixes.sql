-- Review fixes: value checks for update_wine, a backstop on wines.grapes, and an
-- undo reply that says which wine and event was undone.

alter table public.wines
  add constraint wines_grapes_is_list check (jsonb_typeof(grapes) = 'array'),
  add constraint wines_drink_window_range check (
    (drink_from is null or drink_from between 1900 and 2200)
    and (drink_until is null or drink_until between 1900 and 2200));

-- Raise invalid_value (detail = field) unless every given value has the right type and range.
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
                             or (jsonb_typeof(v_val) = 'number' and (v_val #>> '{}')::numeric between 1900 and 2200)
      when 'drink_until' then jsonb_typeof(v_val) = 'null'
                              or (jsonb_typeof(v_val) = 'number' and (v_val #>> '{}')::numeric between 1900 and 2200)
      when 'grapes' then jsonb_typeof(v_val) = 'array'
      when 'pairings' then jsonb_typeof(v_val) = 'array'
                           and not exists (select 1 from jsonb_array_elements(v_val) e where jsonb_typeof(e) <> 'string')
      when 'specs_verified' then jsonb_typeof(v_val) = 'boolean'
      else jsonb_typeof(v_val) in ('string', 'null') -- country, region, appellation, style, description
    end;
    if not coalesce(v_ok, false) then
      raise exception 'invalid_value' using errcode = 'P0001', detail = v_key;
    end if;
  end loop;
end $$;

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
  if p_changes ? 'color'
     and coalesce(p_changes->>'color', '') <> all (array['red', 'white', 'rosé', 'sparkling', 'sweet', 'orange']) then
    raise exception 'invalid_color' using errcode = 'P0001';
  end if;
  perform private.check_wine_values(p_changes);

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

create or replace function public.undo_last() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid := private.current_member_id();
  v_ev public.events;
  v_wine public.wines;
begin
  select * into v_ev from public.events
  where member_id = v_member and undone_at is null
  order by created_at desc, id desc
  limit 1
  for update;
  if not found then
    raise exception 'nothing_to_undo' using errcode = 'P0001';
  end if;
  select * into v_wine from public.wines where id = v_ev.wine_id for update;
  if private.stock_of(v_ev.wine_id) - v_ev.qty_delta < 0 then
    raise exception 'undo_would_go_negative' using errcode = 'P0001';
  end if;
  update public.events set undone_at = now() where id = v_ev.id;
  return jsonb_build_object(
    'undone', jsonb_build_object(
      'event_id', v_ev.id, 'type', v_ev.type, 'qty_delta', v_ev.qty_delta, 'occurred_at', v_ev.occurred_at,
      'wine_id', v_ev.wine_id, 'producer', v_wine.producer, 'name', v_wine.name, 'vintage', v_wine.vintage),
    'in_stock', private.stock_of(v_ev.wine_id));
end $$;

revoke all on function private.check_wine_values(jsonb) from public;
