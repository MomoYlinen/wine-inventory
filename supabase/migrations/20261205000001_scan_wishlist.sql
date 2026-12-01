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
  p_wine jsonb default null,
  p_note text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid := private.current_member_id();
  v_note text := case when private.blank(p_note) then null else trim(p_note) end;
  v_allowed text[] := array['producer', 'name', 'vintage', 'color', 'country', 'region', 'appellation',
                            'grapes', 'abv', 'style', 'drink_from', 'drink_until', 'pairings', 'description',
                            'ref_price', 'ref_price_currency', 'ref_price_source', 'ref_price_url',
                            'ref_price_checked_at'];
  v_key text;
  v_vintage int;
  v_wine uuid := p_wine_id;
  v_created boolean := false;
  v_created_wish boolean := false;
  v_row uuid;
begin
  if p_kind is null or p_kind not in ('wish', 'tasting') then
    raise exception 'invalid_kind' using errcode = 'P0001';
  end if;
  if char_length(v_note) > 500 then
    raise exception 'note_too_long' using errcode = 'P0001';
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
        insert into public.wishes (wine_id, member_id, note) values (v_wine, v_member, v_note) returning id into v_row;
        v_created_wish := true;
      exception when unique_violation then
        select id into v_row from public.wishes where wine_id = v_wine and closed_at is null;
        if v_note is not null then
          update public.wishes set note = v_note where id = v_row;
        end if;
      end;
    elsif v_note is not null then
      update public.wishes set note = v_note where id = v_row;
    end if;
    return jsonb_build_object('wine_id', v_wine, 'wish_id', v_row, 'created_wine', v_created,
                              'created_wish', v_created_wish);
  end if;

  insert into public.tastings (wine_id, member_id, note) values (v_wine, v_member, v_note) returning id into v_row;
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
  update public.wishes set note = v_note where id = p_wish_id and closed_at is null;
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

create or replace function public.restore_tasting(p_tasting_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid := private.current_member_id();
  v_wine uuid;
begin
  update public.tastings set undone_at = null
  where id = p_tasting_id and member_id = v_member and undone_at is not null
  returning wine_id into v_wine;
  if v_wine is null then
    raise exception 'tasting_not_found' using errcode = 'P0001';
  end if;
  return jsonb_build_object('tasting_id', p_tasting_id, 'wine_id', v_wine);
end $$;

-- ---------------------------------------------------------------- grants

revoke all on function public.save_scan(text, uuid, jsonb, text) from public, anon;
revoke all on function public.remove_wish(uuid) from public, anon;
revoke all on function public.reopen_wish(uuid) from public, anon;
revoke all on function public.set_wish_note(uuid, text) from public, anon;
revoke all on function public.undo_tasting(uuid) from public, anon;
revoke all on function public.restore_tasting(uuid) from public, anon;
grant execute on function public.save_scan(text, uuid, jsonb, text) to authenticated;
grant execute on function public.remove_wish(uuid) to authenticated;
grant execute on function public.reopen_wish(uuid) to authenticated;
grant execute on function public.set_wish_note(uuid, text) to authenticated;
grant execute on function public.undo_tasting(uuid) to authenticated;
grant execute on function public.restore_tasting(uuid) to authenticated;

-- ---------------------------------------------------------------- find_wines
-- A withdrawn wine is still found when it has an open wish or a tasting.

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
      and (not private.is_withdrawn(w.id)
           or exists (select 1 from public.wishes x where x.wine_id = w.id and x.closed_at is null)
           or exists (select 1 from public.tastings t where t.wine_id = w.id and t.undone_at is null))
      and private.match_score(p_query, w.producer, w.name) >= private.match_threshold()
    order by score desc, (w.vintage is not distinct from p_vintage) desc, w.vintage desc nulls last
    limit greatest(1, least(coalesce(p_limit, 5), 25));
end $$;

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

-- ---------------------------------------------------------------- read RPCs

create or replace function public.list_wishes()
returns table (wish_id uuid, wine_id uuid, producer text, name text, vintage int, color text, region text,
               label_photo_path text, label_photo_kind text, ref_price numeric, ref_price_source text,
               ref_price_url text, note text, added_by text, created_at timestamptz, in_stock int)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.current_member_id();
  return query
    select s.id, w.id, w.producer, w.name, w.vintage, w.color, w.region, w.label_photo_path, w.label_photo_kind,
           w.ref_price, w.ref_price_source, w.ref_price_url, s.note, m.name, s.created_at,
           private.stock_of(w.id)
    from public.wishes s
    join public.wines w on w.id = s.wine_id
    join public.members m on m.id = s.member_id
    where s.closed_at is null
    order by s.created_at desc, s.id desc;
end $$;

create or replace function public.list_drunk(p_before timestamptz default null, p_limit int default 50)
returns table (kind text, id uuid, wine_id uuid, producer text, name text, vintage int, color text,
               label_photo_path text, label_photo_kind text, drunk_at timestamptz, member_name text,
               rating smallint, mine boolean)
language plpgsql stable security definer set search_path = '' as $$
declare v_member uuid := private.current_member_id();
begin
  return query
    select d.kind, d.id, w.id, w.producer, w.name, w.vintage, w.color, w.label_photo_path, w.label_photo_kind,
           d.drunk_at, m.name, d.rating, d.member_id = v_member
    from (
      select 'cellar'::text as kind, e.id, e.wine_id, e.member_id, e.occurred_at as drunk_at,
             coalesce(
               (select r.rating from public.reviews r where r.event_id = e.id and r.member_id = e.member_id),
               (select r.rating from public.reviews r
                 where r.wine_id = e.wine_id and r.member_id = e.member_id and r.event_id is null)) as rating
      from public.events e
      where e.type = 'consume' and e.undone_at is null
      union all
      select 'elsewhere'::text, t.id, t.wine_id, t.member_id, t.drunk_at,
             (select r.rating from public.reviews r
               where r.wine_id = t.wine_id and r.member_id = t.member_id and r.event_id is null)
      from public.tastings t
      where t.undone_at is null
    ) d
    join public.wines w on w.id = d.wine_id
    join public.members m on m.id = d.member_id
    where d.drunk_at < coalesce(p_before, 'infinity'::timestamptz)
    order by d.drunk_at desc, d.id desc
    limit greatest(1, least(coalesce(p_limit, 50), 100));
end $$;

create or replace function public.scan_match(p_wine jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_wine_id uuid;
begin
  perform private.current_member_id();
  if p_wine is null or jsonb_typeof(p_wine) <> 'object' or private.blank(p_wine->>'producer') then
    return null;
  end if;
  select id into v_wine_id from public.wines
  where merged_into is null
    and identity_key = private.norm(trim(p_wine->>'producer')) || '|'
                       || private.norm(trim(coalesce(p_wine->>'name', ''))) || '|'
                       || coalesce((p_wine->>'vintage')::int::text, 'NV');
  if v_wine_id is null then
    return null;
  end if;
  return jsonb_build_object(
    'wine_id', v_wine_id,
    'in_stock', private.stock_of(v_wine_id),
    'open_wish', exists (select 1 from public.wishes where wine_id = v_wine_id and closed_at is null),
    'last_drunk_at', greatest(
      (select max(e.occurred_at) from public.events e
        where e.wine_id = v_wine_id and e.type = 'consume' and e.undone_at is null),
      (select max(t.drunk_at) from public.tastings t where t.wine_id = v_wine_id and t.undone_at is null)));
end $$;

create or replace function public.get_wine(p_wine_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_wine public.wines;
  v_member uuid := private.current_member_id();
begin
  select * into v_wine from public.wines where id = p_wine_id;
  if not found then
    raise exception 'wine_not_found' using errcode = 'P0001';
  end if;
  return jsonb_build_object(
    'wine', to_jsonb(v_wine) - 'identity_key',
    'in_stock', private.stock_of(p_wine_id),
    'merged_into', v_wine.merged_into,
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', e.id, 'type', e.type, 'qty_delta', e.qty_delta, 'price', e.price, 'currency', e.currency,
               'store', e.store, 'note', e.note, 'occurred_at', e.occurred_at, 'by', m.name,
               'undone', e.undone_at is not null)
             order by e.created_at desc, e.id desc)
      from public.events e join public.members m on m.id = e.member_id
      where e.wine_id = p_wine_id), '[]'::jsonb),
    'reviews', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', r.id, 'by', m.name, 'rating', r.rating, 'note', r.note, 'event_id', r.event_id,
               'created_at', r.created_at)
             order by r.created_at desc, r.id desc)
      from public.reviews r
      join public.members m on m.id = r.member_id
      left join public.events e on e.id = r.event_id
      where r.wine_id = p_wine_id and (r.event_id is null or e.undone_at is null)), '[]'::jsonb),
    'edits', coalesce((
      select jsonb_agg(jsonb_build_object(
               'field', x.field, 'old', x.old_value, 'new', x.new_value, 'by', m.name, 'at', x.created_at)
             order by x.created_at desc, x.id desc)
      from public.wine_edits x join public.members m on m.id = x.member_id
      where x.wine_id = p_wine_id), '[]'::jsonb),
    'open_wish', (
      select jsonb_build_object('id', s.id, 'by', m.name, 'note', s.note, 'created_at', s.created_at)
      from public.wishes s join public.members m on m.id = s.member_id
      where s.wine_id = p_wine_id and s.closed_at is null),
    'tastings', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', t.id, 'by', m.name, 'drunk_at', t.drunk_at, 'mine', t.member_id = v_member)
             order by t.drunk_at desc, t.id desc)
      from public.tastings t join public.members m on m.id = t.member_id
      where t.wine_id = p_wine_id and t.undone_at is null), '[]'::jsonb)
  );
end $$;

revoke all on function public.list_wishes() from public, anon;
revoke all on function public.list_drunk(timestamptz, int) from public, anon;
revoke all on function public.scan_match(jsonb) from public, anon;
grant execute on function public.list_wishes() to authenticated;
grant execute on function public.list_drunk(timestamptz, int) to authenticated;
grant execute on function public.scan_match(jsonb) to authenticated;

-- ---------------------------------------------------------------- merge_wines (+ tastings and wishes)
-- As before, plus the duplicate's tastings and wishes move to the target. Grants are kept.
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
  -- Tastings and wishes follow the wine; one open wish per wine, so the duplicate's open wish yields.
  update public.tastings set wine_id = p_target_id where wine_id = p_duplicate_id;
  update public.wishes set closed_at = now(), closed_by = v_member, closed_reason = 'removed'
  where wine_id = p_duplicate_id and closed_at is null
    and exists (select 1 from public.wishes o where o.wine_id = p_target_id and o.closed_at is null);
  update public.wishes set wine_id = p_target_id where wine_id = p_duplicate_id;
  update public.wines t set label_photo_path = d.label_photo_path, label_photo_kind = d.label_photo_kind
  from public.wines d
  where t.id = p_target_id and d.id = p_duplicate_id and t.label_photo_path is null;
  update public.wines set merged_into = p_target_id where id = p_duplicate_id;
  insert into public.wine_edits (wine_id, member_id, field, old_value, new_value)
  values (p_duplicate_id, v_member, 'merged_into', 'null'::jsonb, to_jsonb(p_target_id));

  return jsonb_build_object('target_id', p_target_id, 'in_stock', private.stock_of(p_target_id));
end $$;
