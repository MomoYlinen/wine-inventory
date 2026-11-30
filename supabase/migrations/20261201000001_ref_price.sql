-- Reference price (what the wine costs in a shop today), looked up from the web.
-- Separate from the price paid on a purchase event. Saving it never touches specs_verified.

alter table public.wines
  add column ref_price numeric(10,2) check (ref_price >= 0),
  add column ref_price_currency text,
  add column ref_price_source text check (ref_price_source in ('alko', 'tallink_silja')),
  add column ref_price_url text,
  add column ref_price_checked_at date;

-- True for a real YYYY-MM-DD calendar date.
create or replace function private.is_iso_date(p text) returns boolean
language plpgsql immutable set search_path = '' as $$
begin
  return p ~ '^\d{4}-\d{2}-\d{2}$' and p::date is not null;
exception when others then
  return false;
end $$;
revoke all on function private.is_iso_date(text) from public;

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

create or replace function public.update_wine(p_wine_id uuid, p_changes jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid := private.current_member_id();
  v_allowed text[] := array['producer', 'name', 'vintage', 'color', 'country', 'region', 'appellation',
                            'grapes', 'abv', 'style', 'drink_from', 'drink_until', 'pairings', 'description',
                            'specs_verified', 'ref_price', 'ref_price_currency', 'ref_price_source',
                            'ref_price_url', 'ref_price_checked_at'];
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
      specs_verified = coalesce(v_new.specs_verified, false),
      ref_price = v_new.ref_price, ref_price_currency = v_new.ref_price_currency,
      ref_price_source = v_new.ref_price_source, ref_price_url = v_new.ref_price_url,
      ref_price_checked_at = v_new.ref_price_checked_at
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

-- add_bottles: new-wine path takes the ref_price keys and checks them (other keys unchanged).
create or replace function public.add_bottles(
  p_quantity int,
  p_wine_id uuid default null,
  p_wine jsonb default null,
  p_confirm_new boolean default false,
  p_price numeric default null,
  p_currency text default 'EUR',
  p_store text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid := private.current_member_id();
  v_allowed text[] := array['producer', 'name', 'vintage', 'color', 'country', 'region', 'appellation',
                            'grapes', 'abv', 'style', 'drink_from', 'drink_until', 'pairings', 'description',
                            'ref_price', 'ref_price_currency', 'ref_price_source', 'ref_price_url',
                            'ref_price_checked_at'];
  v_key text;
  v_vintage int;
  v_candidates jsonb;
  v_new public.wines;
begin
  if p_quantity is null or p_quantity < 1 or p_quantity > 48 then
    raise exception 'invalid_quantity' using errcode = 'P0001';
  end if;

  if p_wine_id is null then
    if p_wine is null or jsonb_typeof(p_wine) <> 'object' then
      raise exception 'missing_field' using errcode = 'P0001';
    end if;
    for v_key in select jsonb_object_keys(p_wine) loop
      if not v_key = any (v_allowed) then
        raise exception 'unknown_field' using errcode = 'P0001', detail = v_key;
      end if;
    end loop;
    perform private.check_wine_values(
      (select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) from jsonb_each(p_wine) where key like 'ref\_price%'));
    if private.blank(p_wine->>'producer') or private.blank(p_wine->>'color') then
      raise exception 'missing_field' using errcode = 'P0001';
    end if;
    if not (p_wine->>'color') = any (array['red', 'white', 'rosé', 'sparkling', 'sweet', 'orange']) then
      raise exception 'invalid_color' using errcode = 'P0001';
    end if;
    v_vintage := (p_wine->>'vintage')::int;

    if not coalesce(p_confirm_new, false) then
      select jsonb_agg(to_jsonb(c)) into v_candidates
      from public.find_wines(trim((p_wine->>'producer') || ' ' || coalesce(p_wine->>'name', '')), v_vintage, 5) c
      where c.vintage is null or v_vintage is null or c.vintage = v_vintage;
      if v_candidates is not null then
        return jsonb_build_object('status', 'possible_duplicates', 'candidates', v_candidates);
      end if;
    end if;

    begin
      insert into public.wines (producer, name, vintage, color, country, region, appellation, grapes, abv,
                                style, drink_from, drink_until, pairings, description,
                                ref_price, ref_price_currency, ref_price_source, ref_price_url,
                                ref_price_checked_at)
      values (trim(p_wine->>'producer'), trim(coalesce(p_wine->>'name', '')), v_vintage, p_wine->>'color',
              p_wine->>'country', p_wine->>'region', p_wine->>'appellation',
              coalesce(p_wine->'grapes', '[]'::jsonb), (p_wine->>'abv')::numeric, p_wine->>'style',
              (p_wine->>'drink_from')::int, (p_wine->>'drink_until')::int,
              coalesce(array(select jsonb_array_elements_text(p_wine->'pairings')), '{}'),
              p_wine->>'description',
              (p_wine->>'ref_price')::numeric, p_wine->>'ref_price_currency', p_wine->>'ref_price_source',
              p_wine->>'ref_price_url', (p_wine->>'ref_price_checked_at')::date)
      returning * into v_new;
    exception when unique_violation then
      raise exception 'exact_duplicate' using errcode = 'P0001';
    end;

    insert into public.events (wine_id, member_id, type, qty_delta, price, currency, store)
    values (v_new.id, v_member, 'purchase', p_quantity, p_price,
            case when p_price is null then null else coalesce(p_currency, 'EUR') end, p_store);
    return jsonb_build_object('status', 'created', 'wine_id', v_new.id, 'in_stock', private.stock_of(v_new.id));
  end if;

  perform private.lock_wine(p_wine_id);
  insert into public.events (wine_id, member_id, type, qty_delta, price, currency, store)
  values (p_wine_id, v_member, 'purchase', p_quantity, p_price,
          case when p_price is null then null else coalesce(p_currency, 'EUR') end, p_store);
  return jsonb_build_object('status', 'added', 'wine_id', p_wine_id, 'in_stock', private.stock_of(p_wine_id));
end $$;

revoke all on function private.check_wine_values(jsonb) from public;
revoke all on function public.add_bottles(int, uuid, jsonb, boolean, numeric, text, text) from public, anon;
revoke all on function public.update_wine(uuid, jsonb) from public, anon;
grant execute on function public.add_bottles(int, uuid, jsonb, boolean, numeric, text, text) to authenticated;
grant execute on function public.update_wine(uuid, jsonb) to authenticated;
