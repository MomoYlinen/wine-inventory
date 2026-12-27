-- Two shop prices per wine: Alko's and Tallink Silja's, each with the vintage it is for.
-- wines.ref_price* stays the price saved last (every current reader and writer keeps working); a trigger copies
-- each saved price to its shop's row here.

alter table public.wines add column ref_price_vintage int;

create table public.wine_prices (
  wine_id uuid not null references public.wines (id) on delete cascade,
  source text not null check (source in ('alko', 'tallink_silja')),
  price numeric(10,2) not null check (price >= 0),
  currency text,
  url text,
  checked_at date,
  vintage int, -- null: the shop does not tell it (or the wine has none)
  primary key (wine_id, source)
);

alter table public.wine_prices enable row level security;
revoke all on public.wine_prices from anon, authenticated;
grant select on public.wine_prices to authenticated;
-- the same rule as for wines
create policy "members can read wine_prices" on public.wine_prices for select to authenticated
  using (private.my_household_uses_wine(wine_id));

insert into public.wine_prices (wine_id, source, price, currency, url, checked_at)
select id, ref_price_source, ref_price, ref_price_currency, ref_price_url, ref_price_checked_at
from public.wines where ref_price is not null and ref_price_source is not null;

create function private.keep_shop_price() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.ref_price is not null and new.ref_price_source is not null then
    insert into public.wine_prices (wine_id, source, price, currency, url, checked_at, vintage)
    values (new.id, new.ref_price_source, new.ref_price, new.ref_price_currency, new.ref_price_url,
            new.ref_price_checked_at, new.ref_price_vintage)
    on conflict (wine_id, source) do update set
      price = excluded.price, currency = excluded.currency, url = excluded.url,
      checked_at = excluded.checked_at, vintage = excluded.vintage;
  elsif new.ref_price is null and tg_op = 'UPDATE' then
    -- cleared: the shop named in the change, else the one saved last
    delete from public.wine_prices
    where wine_id = new.id and source = coalesce(new.ref_price_source, old.ref_price_source);
  end if;
  return null;
end $$;
revoke all on function private.keep_shop_price() from public;

create trigger wines_keep_shop_price
  after insert or update of ref_price, ref_price_currency, ref_price_source, ref_price_url, ref_price_checked_at, ref_price_vintage
  on public.wines for each row execute function private.keep_shop_price();

-- A wine's shop prices for the app, Alko first.
create function private.shop_prices(p_wine_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'source', source, 'price', price, 'currency', currency, 'url', url, 'checked_at', checked_at,
           'vintage', vintage) order by source), '[]'::jsonb)
  from public.wine_prices where wine_id = p_wine_id
$$;
revoke all on function private.shop_prices(uuid) from public;

-- ---------------------------------------------------------------- the functions below gain ref_price_vintage or prices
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
      when 'ref_price_vintage' then jsonb_typeof(v_val) = 'null'
                                    or (jsonb_typeof(v_val) = 'number' and (v_val #>> '{}')::numeric between 1900 and 2200
                                        and (v_val #>> '{}')::numeric = trunc((v_val #>> '{}')::numeric))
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
  v_household uuid := private.current_household_id();
  v_allowed text[] := array['producer', 'name', 'vintage', 'color', 'country', 'region', 'appellation',
                            'grapes', 'abv', 'style', 'drink_from', 'drink_until', 'pairings', 'description',
                            'ref_price', 'ref_price_currency', 'ref_price_source', 'ref_price_url',
                            'ref_price_checked_at', 'ref_price_vintage'];
  v_key text;
  v_vintage int;
  v_candidates jsonb;
  v_new public.wines;
  v_old uuid;
  v_status text := 'created';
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
                                ref_price_checked_at, ref_price_vintage)
      values (trim(p_wine->>'producer'), trim(coalesce(p_wine->>'name', '')), v_vintage, p_wine->>'color',
              p_wine->>'country', p_wine->>'region', p_wine->>'appellation',
              coalesce(p_wine->'grapes', '[]'::jsonb), (p_wine->>'abv')::numeric, p_wine->>'style',
              (p_wine->>'drink_from')::int, (p_wine->>'drink_until')::int,
              coalesce(array(select jsonb_array_elements_text(p_wine->'pairings')), '{}'),
              p_wine->>'description',
              (p_wine->>'ref_price')::numeric, p_wine->>'ref_price_currency', p_wine->>'ref_price_source',
              p_wine->>'ref_price_url', (p_wine->>'ref_price_checked_at')::date,
              (p_wine->>'ref_price_vintage')::int)
      returning * into v_new;
    exception when unique_violation then
      -- Same identity as an existing wine. In this household's cellar already (a live event): exact_duplicate.
      -- Otherwise reuse it (withdrawn, never stocked here, or stocked only by another household).
      select id into v_old from public.wines
      where merged_into is null
        and identity_key = private.norm(trim(p_wine->>'producer')) || '|'
                           || private.norm(trim(coalesce(p_wine->>'name', ''))) || '|'
                           || coalesce(v_vintage::text, 'NV')
      for update;
      if v_old is null or exists (select 1 from public.events
                                  where wine_id = v_old and household_id = v_household and undone_at is null) then
        raise exception 'exact_duplicate' using errcode = 'P0001';
      end if;
      if private.other_household_uses_wine(v_old, v_household) then
        -- shared with another household: its facts stay as they are
        select * into v_new from public.wines where id = v_old;
        v_status := 'added';
      else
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
          ref_price_checked_at = (p_wine->>'ref_price_checked_at')::date,
          ref_price_vintage = (p_wine->>'ref_price_vintage')::int
        where id = v_old
        returning * into v_new;
      end if;
    end;

    insert into public.events (wine_id, member_id, type, qty_delta, price, currency, store)
    values (v_new.id, v_member, 'purchase', p_quantity, p_price,
            case when p_price is null then null else coalesce(p_currency, 'EUR') end, p_store)
    returning id into v_event;
    update public.wishes set closed_at = now(), closed_by = v_member, closed_reason = 'bought', closed_by_event = v_event
    where wine_id = v_new.id and household_id = v_household and closed_at is null
    returning id into v_wish;
    return jsonb_build_object('status', v_status, 'wine_id', v_new.id, 'in_stock', private.stock_of(v_new.id),
                              'closed_wish_id', v_wish);
  end if;

  perform private.lock_wine(p_wine_id);
  insert into public.events (wine_id, member_id, type, qty_delta, price, currency, store)
  values (p_wine_id, v_member, 'purchase', p_quantity, p_price,
          case when p_price is null then null else coalesce(p_currency, 'EUR') end, p_store)
  returning id into v_event;
  update public.wishes set closed_at = now(), closed_by = v_member, closed_reason = 'bought', closed_by_event = v_event
  where wine_id = p_wine_id and household_id = v_household and closed_at is null
  returning id into v_wish;
  return jsonb_build_object('status', 'added', 'wine_id', p_wine_id, 'in_stock', private.stock_of(p_wine_id),
                            'closed_wish_id', v_wish);
end $$;

create or replace function public.save_scan(
  p_kind text,
  p_wine_id uuid default null,
  p_wine jsonb default null,
  p_note text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid := private.current_member_id();
  v_household uuid := private.current_household_id();
  v_note text := case when private.blank(p_note) then null else trim(p_note) end;
  v_allowed text[] := array['producer', 'name', 'vintage', 'color', 'country', 'region', 'appellation',
                            'grapes', 'abv', 'style', 'drink_from', 'drink_until', 'pairings', 'description',
                            'ref_price', 'ref_price_currency', 'ref_price_source', 'ref_price_url',
                            'ref_price_checked_at', 'ref_price_vintage'];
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
                                  ref_price_checked_at, ref_price_vintage)
        values (trim(p_wine->>'producer'), trim(coalesce(p_wine->>'name', '')), v_vintage, p_wine->>'color',
                p_wine->>'country', p_wine->>'region', p_wine->>'appellation',
                coalesce(p_wine->'grapes', '[]'::jsonb), (p_wine->>'abv')::numeric, p_wine->>'style',
                (p_wine->>'drink_from')::int, (p_wine->>'drink_until')::int,
                coalesce(array(select jsonb_array_elements_text(p_wine->'pairings')), '{}'),
                p_wine->>'description',
                (p_wine->>'ref_price')::numeric, p_wine->>'ref_price_currency', p_wine->>'ref_price_source',
                p_wine->>'ref_price_url', (p_wine->>'ref_price_checked_at')::date,
                (p_wine->>'ref_price_vintage')::int)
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
    select id into v_row from public.wishes
    where wine_id = v_wine and household_id = v_household and closed_at is null;
    if v_row is null then
      begin
        insert into public.wishes (wine_id, member_id, note) values (v_wine, v_member, v_note) returning id into v_row;
        v_created_wish := true;
      exception when unique_violation then
        select id into v_row from public.wishes
        where wine_id = v_wine and household_id = v_household and closed_at is null;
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

create or replace function public.update_wine(p_wine_id uuid, p_changes jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid := private.current_member_id();
  v_household uuid := private.current_household_id();
  v_allowed text[] := array['producer', 'name', 'vintage', 'color', 'country', 'region', 'appellation',
                            'grapes', 'abv', 'style', 'drink_from', 'drink_until', 'pairings', 'description',
                            'specs_verified', 'ref_price', 'ref_price_currency', 'ref_price_source',
                            'ref_price_url', 'ref_price_checked_at', 'ref_price_vintage'];
  v_key text;
  v_old public.wines;
  v_new public.wines;
  v_after public.wines;
  v_changed text[] := '{}';
  v_shop text := p_changes->>'ref_price_source';
  v_shop_price jsonb;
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
  -- A price is one set: what the change leaves out is emptied, so one shop's price never keeps the other's
  -- vintage, link or date. The shop itself stays: a corrected amount belongs to the shop it was saved for.
  if p_changes ? 'ref_price' then
    p_changes := '{"ref_price_currency":null,"ref_price_url":null,"ref_price_checked_at":null,"ref_price_vintage":null}'::jsonb
                 || p_changes;
  end if;

  perform private.lock_wine(p_wine_id);
  select * into v_old from public.wines where id = p_wine_id;

  -- A shop named without an amount means that shop's own price. The wine's row may hold the other shop's, so
  -- start from the named shop's; without one there is nothing to change (a price that had no shop gets this one).
  if v_shop is not null and not p_changes ? 'ref_price' and v_shop is distinct from v_old.ref_price_source then
    select jsonb_build_object('ref_price', price, 'ref_price_currency', currency, 'ref_price_url', url,
                              'ref_price_checked_at', checked_at, 'ref_price_vintage', vintage)
    into v_shop_price from public.wine_prices where wine_id = p_wine_id and source = v_shop;
    if v_shop_price is not null then
      p_changes := v_shop_price || p_changes;
    elsif v_old.ref_price_source is not null then
      raise exception 'missing_field' using errcode = 'P0001', detail = 'ref_price';
    end if;
  end if;

  v_new := jsonb_populate_record(v_old, p_changes);

  -- The identity of a wine another household uses stays as it is (compared as the update below would store it).
  if p_changes ?| array['producer', 'name', 'vintage']
     and (trim(v_new.producer) is distinct from v_old.producer
          or coalesce(v_new.name, '') is distinct from v_old.name
          or v_new.vintage is distinct from v_old.vintage)
     and private.other_household_uses_wine(p_wine_id, v_household) then
    raise exception 'shared_identity' using errcode = 'P0001';
  end if;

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
      ref_price_checked_at = v_new.ref_price_checked_at,
      ref_price_vintage = v_new.ref_price_vintage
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

create or replace function public.get_wine(p_wine_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_wine public.wines;
  v_member uuid := private.current_member_id();
  v_household uuid := private.current_household_id();
begin
  select * into v_wine from public.wines where id = p_wine_id;
  if not found then
    raise exception 'wine_not_found' using errcode = 'P0001';
  end if;
  return jsonb_build_object(
    'wine', to_jsonb(v_wine) - 'identity_key',
    'prices', private.shop_prices(p_wine_id),
    'in_stock', private.household_stock(p_wine_id, v_household),
    'merged_into', v_wine.merged_into,
    'events', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', e.id, 'type', e.type, 'qty_delta', e.qty_delta, 'price', e.price, 'currency', e.currency,
               'store', e.store, 'note', e.note, 'occurred_at', e.occurred_at, 'by', m.name,
               'undone', e.undone_at is not null)
             order by e.created_at desc, e.id desc)
      from public.events e join public.members m on m.id = e.member_id
      where e.wine_id = p_wine_id and e.household_id = v_household), '[]'::jsonb),
    'reviews', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', r.id, 'by', m.name, 'rating', r.rating, 'note', r.note, 'event_id', r.event_id,
               'created_at', r.created_at)
             order by r.created_at desc, r.id desc)
      from public.reviews r
      join public.members m on m.id = r.member_id
      left join public.events e on e.id = r.event_id
      where r.wine_id = p_wine_id and r.household_id = v_household
        and (r.event_id is null or e.undone_at is null)), '[]'::jsonb),
    'edits', coalesce((
      select jsonb_agg(jsonb_build_object(
               'field', x.field, 'old', x.old_value, 'new', x.new_value,
               'by', case when m.household_id = v_household then m.name else 'Toinen talous' end,
               'at', x.created_at)
             order by x.created_at desc, x.id desc)
      from public.wine_edits x join public.members m on m.id = x.member_id
      where x.wine_id = p_wine_id), '[]'::jsonb),
    'open_wish', (
      select jsonb_build_object('id', s.id, 'by', m.name, 'note', s.note, 'created_at', s.created_at)
      from public.wishes s join public.members m on m.id = s.member_id
      where s.wine_id = p_wine_id and s.household_id = v_household and s.closed_at is null),
    'tastings', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', t.id, 'by', m.name, 'drunk_at', t.drunk_at, 'mine', t.member_id = v_member)
             order by t.drunk_at desc, t.id desc)
      from public.tastings t join public.members m on m.id = t.member_id
      where t.wine_id = p_wine_id and t.household_id = v_household and t.undone_at is null), '[]'::jsonb)
  );
end $$;

-- a new column in the result: drop and create, with the same grants
drop function public.list_wishes();
create function public.list_wishes()
returns table (wish_id uuid, wine_id uuid, producer text, name text, vintage int, color text, region text,
               label_photo_path text, label_photo_kind text, ref_price numeric, ref_price_source text,
               ref_price_url text, note text, added_by text, created_at timestamptz, in_stock int,
               prices jsonb)
language plpgsql stable security definer set search_path = '' as $$
declare v_household uuid := private.current_household_id();
begin
  return query
    select s.id, w.id, w.producer, w.name, w.vintage, w.color, w.region, w.label_photo_path, w.label_photo_kind,
           w.ref_price, w.ref_price_source, w.ref_price_url, s.note, m.name, s.created_at,
           private.household_stock(w.id, v_household), private.shop_prices(w.id)
    from public.wishes s
    join public.wines w on w.id = s.wine_id
    join public.members m on m.id = s.member_id
    where s.household_id = v_household and s.closed_at is null
    order by s.created_at desc, s.id desc;
end $$;
revoke all on function public.list_wishes() from public, anon;
grant execute on function public.list_wishes() to authenticated;
