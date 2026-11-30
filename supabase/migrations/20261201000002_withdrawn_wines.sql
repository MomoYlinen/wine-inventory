-- A wine whose every stock event has been undone ("withdrawn") disappears from search and lists,
-- and adding the same wine again reuses its row.

create or replace function private.is_withdrawn(p_wine_id uuid) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from public.events where wine_id = p_wine_id)
     and not exists (select 1 from public.events where wine_id = p_wine_id and undone_at is null)
$$;
revoke all on function private.is_withdrawn(uuid) from public;

create or replace function public.find_wines(p_query text, p_vintage int default null, p_limit int default 5)
returns table (wine_id uuid, producer text, name text, vintage int, color text, in_stock int, similarity real)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.current_member_id();
  return query
    select w.id, w.producer, w.name, w.vintage, w.color, private.stock_of(w.id),
           private.match_score(p_query, w.producer, w.name) as score
    from public.wines w
    where w.merged_into is null
      and not private.is_withdrawn(w.id)
      and private.match_score(p_query, w.producer, w.name) >= private.match_threshold()
    order by score desc, (w.vintage is not distinct from p_vintage) desc, w.vintage desc nulls last
    limit greatest(1, least(coalesce(p_limit, 5), 25));
end $$;

create or replace function public.list_inventory(
  p_color text default null,
  p_region text default null,
  p_grape text default null,
  p_ready_now boolean default false
) returns table (wine_id uuid, producer text, name text, vintage int, color text, region text,
                 in_stock int, drink_from int, drink_until int)
language plpgsql stable security definer set search_path = '' as $$
declare v_year int := extract(year from now())::int;
begin
  perform private.current_member_id();
  return query
    select w.id, w.producer, w.name, w.vintage, w.color, w.region, s.in_stock, w.drink_from, w.drink_until
    from public.wines w
    join public.wine_stock s on s.wine_id = w.id
    where w.merged_into is null
      and not private.is_withdrawn(w.id)
      and s.in_stock > 0
      and (p_color is null or w.color = p_color)
      and (p_region is null or private.norm(concat_ws(' ', w.country, w.region, w.appellation))
                                 like '%' || private.norm(p_region) || '%')
      and (p_grape is null or exists (
             select 1 from jsonb_array_elements(w.grapes) g
             where private.norm(coalesce(g->>'grape', g#>>'{}')) like '%' || private.norm(p_grape) || '%'))
      and (not coalesce(p_ready_now, false)
           or ((w.drink_from is null or w.drink_from <= v_year)
               and (w.drink_until is null or w.drink_until >= v_year)))
    order by w.color, w.producer, w.vintage;
end $$;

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
  v_old uuid;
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
      -- Same identity as an existing wine: reuse it only when it is withdrawn.
      select id into v_old from public.wines
      where merged_into is null
        and identity_key = private.norm(trim(p_wine->>'producer')) || '|'
                           || private.norm(trim(coalesce(p_wine->>'name', ''))) || '|'
                           || coalesce(v_vintage::text, 'NV')
      for update;
      if v_old is null or not private.is_withdrawn(v_old) then
        raise exception 'exact_duplicate' using errcode = 'P0001';
      end if;
      update public.wines set
        producer = trim(p_wine->>'producer'), name = trim(coalesce(p_wine->>'name', '')), vintage = v_vintage,
        color = p_wine->>'color', country = p_wine->>'country', region = p_wine->>'region',
        appellation = p_wine->>'appellation', grapes = coalesce(p_wine->'grapes', '[]'::jsonb),
        abv = (p_wine->>'abv')::numeric, style = p_wine->>'style',
        drink_from = (p_wine->>'drink_from')::int, drink_until = (p_wine->>'drink_until')::int,
        pairings = coalesce(array(select jsonb_array_elements_text(p_wine->'pairings')), '{}'),
        description = p_wine->>'description', specs_verified = false,
        ref_price = (p_wine->>'ref_price')::numeric, ref_price_currency = p_wine->>'ref_price_currency',
        ref_price_source = p_wine->>'ref_price_source', ref_price_url = p_wine->>'ref_price_url',
        ref_price_checked_at = (p_wine->>'ref_price_checked_at')::date
      where id = v_old
      returning * into v_new;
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

revoke all on function public.find_wines(text, int, int) from public, anon;
revoke all on function public.list_inventory(text, text, text, boolean) from public, anon;
revoke all on function public.add_bottles(int, uuid, jsonb, boolean, numeric, text, text) from public, anon;
grant execute on function public.find_wines(text, int, int) to authenticated;
grant execute on function public.list_inventory(text, text, text, boolean) to authenticated;
grant execute on function public.add_bottles(int, uuid, jsonb, boolean, numeric, text, text) to authenticated;
