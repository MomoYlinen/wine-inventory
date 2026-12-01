-- Scan, wishlist and "drank it elsewhere": tables, RLS and the write RPCs.
-- Later sections of this file extend add_bottles, undo_last and list_wines and add the read RPCs.

-- ---------------------------------------------------------------- tables

create table public.wishes (
  id uuid primary key default gen_random_uuid(),
  wine_id uuid not null references public.wines (id),
  member_id uuid not null references public.members (id),
  note text check (char_length(note) <= 500),
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  closed_by uuid references public.members (id),
  closed_reason text check (closed_reason in ('removed', 'bought')),
  closed_by_event uuid references public.events (id)
);
create unique index wishes_open_uniq on public.wishes (wine_id) where closed_at is null;
create index wishes_wine_idx on public.wishes (wine_id);

create table public.tastings (
  id uuid primary key default gen_random_uuid(),
  wine_id uuid not null references public.wines (id),
  member_id uuid not null references public.members (id),
  drunk_at timestamptz not null default now(),
  note text check (char_length(note) <= 500),
  created_at timestamptz not null default now(),
  undone_at timestamptz
);
create index tastings_wine_idx on public.tastings (wine_id);
create index tastings_drunk_idx on public.tastings (drunk_at desc);

do $$
declare t text;
begin
  foreach t in array array['wishes', 'tastings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke insert, update, delete, truncate on public.%I from anon, authenticated', t);
    execute format(
      'create policy %I on public.%I for select to authenticated using ((select private.is_member()))',
      'members can read ' || t, t);
  end loop;
end $$;

-- ---------------------------------------------------------------- helpers

create or replace function private.has_stock_events(p_wine_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.events where wine_id = p_wine_id)
$$;
revoke all on function private.has_stock_events(uuid) from public;

-- ---------------------------------------------------------------- save_scan

create or replace function public.save_scan(
  p_kind text,
  p_wine_id uuid default null,
  p_wine jsonb default null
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
  v_wine uuid := p_wine_id;
  v_created boolean := false;
  v_row uuid;
begin
  if p_kind is null or p_kind not in ('wish', 'tasting') then
    raise exception 'invalid_kind' using errcode = 'P0001';
  end if;

  if v_wine is null then
    if p_wine is null or jsonb_typeof(p_wine) <> 'object' then
      raise exception 'missing_field' using errcode = 'P0001';
    end if;
    for v_key in select jsonb_object_keys(p_wine) loop
      if not v_key = any (v_allowed) then
        raise exception 'unknown_field' using errcode = 'P0001', detail = v_key;
      end if;
    end loop;
    if private.blank(p_wine->>'producer') or private.blank(p_wine->>'color') then
      raise exception 'missing_field' using errcode = 'P0001';
    end if;
    if not (p_wine->>'color') = any (array['red', 'white', 'rosé', 'sparkling', 'sweet', 'orange']) then
      raise exception 'invalid_color' using errcode = 'P0001';
    end if;
    perform private.check_wine_values(p_wine);
    v_vintage := (p_wine->>'vintage')::int;

    select id into v_wine from public.wines
    where merged_into is null
      and identity_key = private.norm(trim(p_wine->>'producer')) || '|'
                         || private.norm(trim(coalesce(p_wine->>'name', ''))) || '|'
                         || coalesce(v_vintage::text, 'NV');

    if v_wine is null then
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
        returning id into v_wine;
        v_created := true;
        insert into public.wine_edits (wine_id, member_id, field, old_value, new_value)
        values (v_wine, v_member, 'created', null, p_wine);
      exception when unique_violation then
        select id into v_wine from public.wines
        where merged_into is null
          and identity_key = private.norm(trim(p_wine->>'producer')) || '|'
                             || private.norm(trim(coalesce(p_wine->>'name', ''))) || '|'
                             || coalesce(v_vintage::text, 'NV');
        if v_wine is null then
          raise exception 'exact_duplicate' using errcode = 'P0001';
        end if;
      end;
    end if;
  elsif not exists (select 1 from public.wines where id = v_wine and merged_into is null) then
    raise exception 'wine_not_found' using errcode = 'P0001';
  end if;

  if p_kind = 'wish' then
    select id into v_row from public.wishes where wine_id = v_wine and closed_at is null;
    if v_row is null then
      begin
        insert into public.wishes (wine_id, member_id) values (v_wine, v_member) returning id into v_row;
      exception when unique_violation then
        select id into v_row from public.wishes where wine_id = v_wine and closed_at is null;
      end;
    end if;
    return jsonb_build_object('wine_id', v_wine, 'wish_id', v_row, 'created_wine', v_created);
  end if;

  insert into public.tastings (wine_id, member_id) values (v_wine, v_member) returning id into v_row;
  return jsonb_build_object('wine_id', v_wine, 'tasting_id', v_row, 'created_wine', v_created);
end $$;

-- ---------------------------------------------------------------- wish RPCs

create or replace function public.remove_wish(p_wish_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid := private.current_member_id();
  v_wine uuid;
begin
  update public.wishes
  set closed_at = now(), closed_by = v_member, closed_reason = 'removed'
  where id = p_wish_id and closed_at is null
  returning wine_id into v_wine;
  if v_wine is null then
    raise exception 'wish_not_found' using errcode = 'P0001';
  end if;
  return jsonb_build_object('wish_id', p_wish_id, 'wine_id', v_wine);
end $$;

create or replace function public.reopen_wish(p_wish_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_wine uuid;
begin
  perform private.current_member_id();
  select wine_id into v_wine from public.wishes
  where id = p_wish_id and closed_reason = 'removed' for update;
  if v_wine is null or exists (select 1 from public.wishes where wine_id = v_wine and closed_at is null) then
    raise exception 'wish_not_found' using errcode = 'P0001';
  end if;
  begin
    update public.wishes set closed_at = null, closed_by = null, closed_reason = null, closed_by_event = null
    where id = p_wish_id;
  exception when unique_violation then
    raise exception 'wish_not_found' using errcode = 'P0001';
  end;
  return jsonb_build_object('wish_id', p_wish_id, 'wine_id', v_wine);
end $$;

create or replace function public.set_wish_note(p_wish_id uuid, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_note text := case when private.blank(p_note) then null else trim(p_note) end;
begin
  perform private.current_member_id();
  if char_length(v_note) > 500 then
    raise exception 'note_too_long' using errcode = 'P0001';
  end if;
  update public.wishes set note = v_note where id = p_wish_id;
  if not found then
    raise exception 'wish_not_found' using errcode = 'P0001';
  end if;
end $$;

-- ---------------------------------------------------------------- tasting RPC

create or replace function public.undo_tasting(p_tasting_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid := private.current_member_id();
  v_wine uuid;
begin
  update public.tastings set undone_at = now()
  where id = p_tasting_id and member_id = v_member and undone_at is null
  returning wine_id into v_wine;
  if v_wine is null then
    raise exception 'tasting_not_found' using errcode = 'P0001';
  end if;
  return jsonb_build_object('tasting_id', p_tasting_id, 'wine_id', v_wine);
end $$;

-- ---------------------------------------------------------------- grants

revoke all on function public.save_scan(text, uuid, jsonb) from public, anon;
revoke all on function public.remove_wish(uuid) from public, anon;
revoke all on function public.reopen_wish(uuid) from public, anon;
revoke all on function public.set_wish_note(uuid, text) from public, anon;
revoke all on function public.undo_tasting(uuid) from public, anon;
grant execute on function public.save_scan(text, uuid, jsonb) to authenticated;
grant execute on function public.remove_wish(uuid) to authenticated;
grant execute on function public.reopen_wish(uuid) to authenticated;
grant execute on function public.set_wish_note(uuid, text) to authenticated;
grant execute on function public.undo_tasting(uuid) to authenticated;

-- ---------------------------------------------------------------- cellar rules
-- Buying closes the wish and reuses a never-stocked wine; undo reopens the wish; wines that only have
-- a wish or tastings stay out of the cellar lists (find_wines and get_wine still see them).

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
  v_event uuid;
  v_wish uuid;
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
    if private.blank(p_wine->>'producer') or private.blank(p_wine->>'color') then
      raise exception 'missing_field' using errcode = 'P0001';
    end if;
    if not (p_wine->>'color') = any (array['red', 'white', 'rosé', 'sparkling', 'sweet', 'orange']) then
      raise exception 'invalid_color' using errcode = 'P0001';
    end if;
    perform private.check_wine_values(p_wine);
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
      -- Same identity as an existing wine: reuse it only when it is withdrawn or was never stocked
      -- (a wine that so far only has a wish or tastings).
      select id into v_old from public.wines
      where merged_into is null
        and identity_key = private.norm(trim(p_wine->>'producer')) || '|'
                           || private.norm(trim(coalesce(p_wine->>'name', ''))) || '|'
                           || coalesce(v_vintage::text, 'NV')
      for update;
      if v_old is null or not (private.is_withdrawn(v_old) or not private.has_stock_events(v_old)) then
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
            case when p_price is null then null else coalesce(p_currency, 'EUR') end, p_store)
    returning id into v_event;
    update public.wishes set closed_at = now(), closed_by = v_member, closed_reason = 'bought', closed_by_event = v_event
    where wine_id = v_new.id and closed_at is null
    returning id into v_wish;
    return jsonb_build_object('status', 'created', 'wine_id', v_new.id, 'in_stock', private.stock_of(v_new.id),
                              'closed_wish_id', v_wish);
  end if;

  perform private.lock_wine(p_wine_id);
  insert into public.events (wine_id, member_id, type, qty_delta, price, currency, store)
  values (p_wine_id, v_member, 'purchase', p_quantity, p_price,
          case when p_price is null then null else coalesce(p_currency, 'EUR') end, p_store)
  returning id into v_event;
  update public.wishes set closed_at = now(), closed_by = v_member, closed_reason = 'bought', closed_by_event = v_event
  where wine_id = p_wine_id and closed_at is null
  returning id into v_wish;
  return jsonb_build_object('status', 'added', 'wine_id', p_wine_id, 'in_stock', private.stock_of(p_wine_id),
                            'closed_wish_id', v_wish);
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
  -- Undoing the purchase that closed a wish reopens it, unless another wish of the wine is open by now.
  begin
    update public.wishes set closed_at = null, closed_by = null, closed_reason = null, closed_by_event = null
    where closed_by_event = v_ev.id
      and not exists (select 1 from public.wishes o where o.wine_id = v_ev.wine_id and o.closed_at is null);
  exception when unique_violation then
    null;
  end;
  return jsonb_build_object(
    'undone', jsonb_build_object(
      'event_id', v_ev.id, 'type', v_ev.type, 'qty_delta', v_ev.qty_delta, 'occurred_at', v_ev.occurred_at,
      'wine_id', v_ev.wine_id, 'producer', v_wine.producer, 'name', v_wine.name, 'vintage', v_wine.vintage),
    'in_stock', private.stock_of(v_ev.wine_id));
end $$;


create or replace function public.list_wines(p_include_finished boolean default false)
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
      and private.has_stock_events(w.id)
      and (coalesce(p_include_finished, false) or s.in_stock > 0)
    order by w.producer, w.name, w.vintage;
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
      and private.has_stock_events(w.id)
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


-- create or replace keeps the existing grants of these four functions.
