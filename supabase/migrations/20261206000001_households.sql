-- Households: the shared wine catalog stays shared, everything else belongs to a household.
-- Sections are appended by later tasks; this one is "tables and keys".

-- ---------------------------------------------------------------- tables and keys

create table public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  created_at timestamptz not null default now()
);

-- Every existing member goes into one household, Koti.
create temp table _koti (id uuid) on commit drop;
insert into _koti select gen_random_uuid();
insert into public.households (id, name) select id, 'Koti' from _koti;

alter table public.members add column household_id uuid;
update public.members set household_id = (select id from _koti);
alter table public.members
  alter column household_id set not null,
  add constraint members_household_fk foreign key (household_id) references public.households (id),
  add constraint members_id_household_uniq unique (id, household_id);

create or replace function private.members_household_fixed() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.household_id is distinct from old.household_id then
    raise exception 'household_fixed' using errcode = 'P0001';
  end if;
  return new;
end $$;

create trigger members_household_fixed
  before update of household_id on public.members
  for each row execute function private.members_household_fixed();

-- The household of a member; the helper the insert trigger and the functions use.
create or replace function private.member_household(p_member_id uuid) returns uuid
language sql stable security definer set search_path = '' as $$
  select household_id from public.members where id = p_member_id
$$;

-- Fills household_id from the member when the insert gives none. A given value is kept, and the
-- composite foreign key below refuses it if it is not the member's household.
create or replace function private.set_household_from_member() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.household_id is null then
    new.household_id := private.member_household(new.member_id);
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['events', 'reviews', 'wishes', 'tastings', 'photo_upload_tokens',
                           'label_reads', 'pairing_chats'] loop
    execute format('alter table public.%I add column household_id uuid', t);
    execute format(
      'update public.%I x set household_id = m.household_id from public.members m where m.id = x.member_id', t);
    execute format('alter table public.%I alter column household_id set not null', t);
    execute format(
      'alter table public.%I add constraint %I foreign key (member_id, household_id) '
      'references public.members (id, household_id)', t, t || '_member_household_fk');
    execute format('create index %I on public.%I (household_id)', t || '_household_idx', t);
    execute format(
      'create trigger set_household before insert on public.%I '
      'for each row execute function private.set_household_from_member()', t);
  end loop;
end $$;

-- A referenced event or closing member must be in the row's own household.
-- Match simple: a null event_id / closed_by skips the check.
alter table public.events add constraint events_id_household_uniq unique (id, household_id);
alter table public.reviews add constraint reviews_event_household_fk
  foreign key (event_id, household_id) references public.events (id, household_id);
alter table public.wishes add constraint wishes_event_household_fk
  foreign key (closed_by_event, household_id) references public.events (id, household_id);
alter table public.wishes add constraint wishes_closed_by_household_fk
  foreign key (closed_by, household_id) references public.members (id, household_id);

-- One open wish per wine per household.
drop index public.wishes_open_uniq;
create unique index wishes_open_uniq on public.wishes (household_id, wine_id) where closed_at is null;

create or replace function private.current_household_id() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v_id uuid;
begin
  select household_id into v_id from public.members where user_id = auth.uid();
  if v_id is null then
    raise exception 'not_a_member' using errcode = 'P0001';
  end if;
  return v_id;
end $$;

revoke all on function private.current_household_id() from public;
revoke all on function private.member_household(uuid) from public;
revoke all on function private.set_household_from_member() from public;
revoke all on function private.members_household_fixed() from public;
grant execute on function private.current_household_id() to authenticated;

alter table public.households enable row level security;
revoke insert, update, delete, truncate on public.households from anon, authenticated;
create policy "members can read their household" on public.households for select to authenticated
  using (id in (select household_id from public.members where user_id = (select auth.uid())));


-- ---------------------------------------------------------------- stock and RLS

-- Stock is per household: one row per household and wine that has events.
drop view public.wine_stock;
create view public.wine_stock with (security_invoker = true) as
  select e.household_id, e.wine_id,
         coalesce(sum(e.qty_delta) filter (where e.undone_at is null), 0)::int as in_stock
  from public.events e
  group by e.household_id, e.wine_id;
grant select on public.wine_stock to authenticated;

create or replace function private.my_household() returns uuid
language sql stable security definer set search_path = '' as $$
  select household_id from public.members where user_id = auth.uid()
$$;

create or replace function private.household_stock(p_wine_id uuid, p_household uuid) returns int
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(qty_delta), 0)::int from public.events
  where wine_id = p_wine_id and household_id = p_household and undone_at is null
$$;

create or replace function private.household_uses_wine(p_wine_id uuid, p_household uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.events where wine_id = p_wine_id and household_id = p_household)
      or exists (select 1 from public.reviews where wine_id = p_wine_id and household_id = p_household)
      or exists (select 1 from public.wishes where wine_id = p_wine_id and household_id = p_household)
      or exists (select 1 from public.tastings where wine_id = p_wine_id and household_id = p_household)
$$;

-- The caller's household stock (existing callers scope automatically).
create or replace function private.stock_of(p_wine_id uuid) returns int
language sql stable security definer set search_path = '' as $$
  select private.household_stock(p_wine_id, private.current_household_id())
$$;

revoke all on function private.my_household() from public;
revoke all on function private.household_stock(uuid, uuid) from public;
revoke all on function private.household_uses_wine(uuid, uuid) from public;
grant execute on function private.my_household() to authenticated;
grant execute on function private.household_uses_wine(uuid, uuid) to authenticated;
grant execute on function private.member_household(uuid) to authenticated;

-- Read policies: a member sees their own household's rows.
drop policy "members can read their household" on public.households;
create policy "members can read their household" on public.households for select to authenticated
  using (id = (select private.my_household()));

do $$
declare t text;
begin
  foreach t in array array['members', 'events', 'reviews', 'wishes', 'tastings'] loop
    execute format('drop policy %I on public.%I', 'members can read ' || t, t);
    execute format(
      'create policy %I on public.%I for select to authenticated using (household_id = (select private.my_household()))',
      'members can read ' || t, t);
  end loop;
end $$;

drop policy "members can read wines" on public.wines;
create policy "members can read wines" on public.wines for select to authenticated
  using (private.household_uses_wine(id, (select private.my_household())));

drop policy "members can read wine_edits" on public.wine_edits;
create policy "members can read wine_edits" on public.wine_edits for select to authenticated
  using (private.member_household(member_id) = (select private.my_household()));

-- ---------------------------------------------------------------- read functions on the household view
-- Minimal patch (Task 4 rewrites these): stock is the caller's household stock, 0 when it has no events.
-- create or replace keeps the existing grants.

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
    -- the caller's household stock; a wine without its events has 0
    cross join lateral (select coalesce((select ws.in_stock from public.wine_stock ws
                                          where ws.wine_id = w.id
                                            and ws.household_id = private.current_household_id()), 0) as in_stock) s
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
    -- the caller's household stock; a wine without its events has 0
    cross join lateral (select coalesce((select ws.in_stock from public.wine_stock ws
                                          where ws.wine_id = w.id
                                            and ws.household_id = private.current_household_id()), 0) as in_stock) s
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

create or replace function public.pairing_cellar()
returns table (wine_id uuid, producer text, name text, vintage int, color text, country text, region text,
               appellation text, grapes jsonb, drink_from int, drink_until int, in_stock int,
               label_photo_path text, label_photo_kind text, style text, pairings text[], ratings jsonb)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.current_member_id();
  return query
    select w.id, w.producer, w.name, w.vintage, w.color, w.country, w.region, w.appellation, w.grapes,
           w.drink_from, w.drink_until, s.in_stock, w.label_photo_path, w.label_photo_kind, w.style, w.pairings,
           -- each member's most recent rating (reviews whose event is undone left out, as in get_wine)
           coalesce((
             select jsonb_agg(jsonb_build_object('by', l.name, 'rating', l.rating) order by l.name, l.member_id)
             from (select distinct on (r.member_id) r.member_id, m.name, r.rating
                   from public.reviews r
                   join public.members m on m.id = r.member_id
                   left join public.events e on e.id = r.event_id
                   where r.wine_id = w.id and r.rating is not null and (r.event_id is null or e.undone_at is null)
                   order by r.member_id, r.created_at desc, r.id desc) l), '[]'::jsonb)
    from public.wines w
    -- the caller's household stock; a wine without its events has 0
    cross join lateral (select coalesce((select ws.in_stock from public.wine_stock ws
                                          where ws.wine_id = w.id
                                            and ws.household_id = private.current_household_id()), 0) as in_stock) s
    where w.merged_into is null
      and not private.is_withdrawn(w.id)
      and s.in_stock > 0
    order by w.id;
end $$;


-- ---------------------------------------------------------------- write and lookup RPCs
-- Writes and lookups act only on the caller's household; an event, wish or tasting id of another household
-- behaves like a missing id. Catalog searches (find_wines, scan_match, the duplicate check) still see every wine.
-- find_wines, drink_bottle, adjust_stock, create_photo_upload_token, count_label_read, count_photo_fetch and
-- pairing_chat_save need no change: their stock comes from the scoped private.stock_of, and the rest are per member.
-- create or replace keeps every existing grant.

-- Policy helpers that only ever ask about the caller's own household (ruling R3). The two-argument helpers stay
-- for security definer functions, which call them as owner.
create or replace function private.my_household_uses_wine(p_wine_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.household_uses_wine(p_wine_id, private.my_household())
$$;

create or replace function private.is_my_household_member(p_member_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select private.member_household(p_member_id) = private.my_household()
$$;

-- Does any household other than p_household have a row (event, review, wish or tasting) on the wine?
create or replace function private.other_household_uses_wine(p_wine_id uuid, p_household uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.events where wine_id = p_wine_id and household_id <> p_household)
      or exists (select 1 from public.reviews where wine_id = p_wine_id and household_id <> p_household)
      or exists (select 1 from public.wishes where wine_id = p_wine_id and household_id <> p_household)
      or exists (select 1 from public.tastings where wine_id = p_wine_id and household_id <> p_household)
$$;

revoke all on function private.my_household_uses_wine(uuid) from public;
revoke all on function private.is_my_household_member(uuid) from public;
revoke all on function private.other_household_uses_wine(uuid, uuid) from public;
grant execute on function private.my_household_uses_wine(uuid) to authenticated;
grant execute on function private.is_my_household_member(uuid) to authenticated;
revoke execute on function private.household_uses_wine(uuid, uuid) from authenticated;
revoke execute on function private.member_household(uuid) from authenticated;

drop policy "members can read wines" on public.wines;
create policy "members can read wines" on public.wines for select to authenticated
  using (private.my_household_uses_wine(id));

drop policy "members can read wine_edits" on public.wine_edits;
create policy "members can read wine_edits" on public.wine_edits for select to authenticated
  using (private.is_my_household_member(member_id));

-- ---------------------------------------------------------------- add_bottles
-- A new wine whose identity is already in the catalog is reused. exact_duplicate only when the caller's household
-- has it in the cellar (a live event). Its facts are replaced, as before, only when no other household has a row
-- on it; otherwise they are kept and the bottles are added ('added').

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
                            'ref_price_checked_at'];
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
          ref_price_checked_at = (p_wine->>'ref_price_checked_at')::date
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

-- ---------------------------------------------------------------- undo_last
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
  -- Undoing the purchase that closed a wish reopens it, unless another wish of the wine is open by now
  -- in the same household.
  begin
    update public.wishes set closed_at = null, closed_by = null, closed_reason = null, closed_by_event = null
    where closed_by_event = v_ev.id
      and not exists (select 1 from public.wishes o
                      where o.wine_id = v_ev.wine_id and o.household_id = v_ev.household_id and o.closed_at is null);
  exception when unique_violation then
    null;
  end;
  return jsonb_build_object(
    'undone', jsonb_build_object(
      'event_id', v_ev.id, 'type', v_ev.type, 'qty_delta', v_ev.qty_delta, 'occurred_at', v_ev.occurred_at,
      'wine_id', v_ev.wine_id, 'producer', v_wine.producer, 'name', v_wine.name, 'vintage', v_wine.vintage),
    'in_stock', private.stock_of(v_ev.wine_id));
end $$;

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
  v_household uuid := private.current_household_id();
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
    where wine_id = p_wine_id and household_id = v_household and type = 'consume' and undone_at is null
    order by created_at desc, id desc limit 1;
  elsif not exists (select 1 from public.events
                    where id = v_event and household_id = v_household and wine_id = p_wine_id
                      and type = 'consume') then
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

-- ---------------------------------------------------------------- save_scan
-- The catalog lookup is shared; the open wish is the caller's household's own.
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

-- ---------------------------------------------------------------- wish and tasting RPCs
create or replace function public.remove_wish(p_wish_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid := private.current_member_id();
  v_wine uuid;
begin
  update public.wishes
  set closed_at = now(), closed_by = v_member, closed_reason = 'removed'
  where id = p_wish_id and household_id = private.current_household_id() and closed_at is null
  returning wine_id into v_wine;
  if v_wine is null then
    raise exception 'wish_not_found' using errcode = 'P0001';
  end if;
  return jsonb_build_object('wish_id', p_wish_id, 'wine_id', v_wine);
end $$;

create or replace function public.reopen_wish(p_wish_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_household uuid := private.current_household_id();
  v_wine uuid;
begin
  perform private.current_member_id();
  select wine_id into v_wine from public.wishes
  where id = p_wish_id and household_id = v_household and closed_reason = 'removed' for update;
  if v_wine is null or exists (select 1 from public.wishes
                               where wine_id = v_wine and household_id = v_household and closed_at is null) then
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
  update public.wishes set note = v_note
  where id = p_wish_id and household_id = private.current_household_id() and closed_at is null;
  if not found then
    raise exception 'wish_not_found' using errcode = 'P0001';
  end if;
end $$;

-- A tasting is already the caller's own (member_id); the household filter states the rule explicitly.
create or replace function public.undo_tasting(p_tasting_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid := private.current_member_id();
  v_wine uuid;
begin
  update public.tastings set undone_at = now()
  where id = p_tasting_id and household_id = private.current_household_id() and member_id = v_member
    and undone_at is null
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
  where id = p_tasting_id and household_id = private.current_household_id() and member_id = v_member
    and undone_at is not null
  returning wine_id into v_wine;
  if v_wine is null then
    raise exception 'tasting_not_found' using errcode = 'P0001';
  end if;
  return jsonb_build_object('tasting_id', p_tasting_id, 'wine_id', v_wine);
end $$;

-- ---------------------------------------------------------------- scan_match
-- Finds any catalog wine; stock, open wish and last drunk are the caller's household's.
create or replace function public.scan_match(p_wine jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  v_household uuid := private.current_household_id();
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
    'open_wish', exists (select 1 from public.wishes
                         where wine_id = v_wine_id and household_id = v_household and closed_at is null),
    'last_drunk_at', greatest(
      (select max(e.occurred_at) from public.events e
        where e.wine_id = v_wine_id and e.household_id = v_household and e.type = 'consume' and e.undone_at is null),
      (select max(t.drunk_at) from public.tastings t
        where t.wine_id = v_wine_id and t.household_id = v_household and t.undone_at is null)));
end $$;

-- ---------------------------------------------------------------- pairing_chat_open
-- others: the members of the caller's household Viiniapuri may name. The idle-chat cleanup stays global.
create or replace function public.pairing_chat_open(p_id uuid default null, p_photo boolean default false) returns json
language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid := private.current_member_id();
  v_household uuid := private.current_household_id();
  v_day date := (now() at time zone 'utc')::date;
  v_chat public.pairing_chats;
  v_count int;
begin
  delete from public.pairing_chats where updated_at < now() - interval '24 hours';

  select * into v_chat from public.pairing_chats where id = p_id and member_id = v_member for update;
  -- 20 user messages, a stored history already near the save cap (400000 bytes plus 700000 per photo),
  -- or a fifth photo: no further paid run
  if found and (v_chat.user_messages >= 20
                or octet_length(v_chat.history::text) > 300000 + v_chat.photos * 700000
                or (p_photo and v_chat.photos >= 4)) then
    raise exception 'chat_too_long' using errcode = 'P0001';
  end if;

  insert into public.label_reads (member_id, day) values (v_member, v_day)
  on conflict (member_id, day) do nothing;
  select chat_messages into v_count from public.label_reads
  where member_id = v_member and day = v_day for update;
  if v_count >= 60 then
    raise exception 'chat_limit' using errcode = 'P0001';
  end if;
  update public.label_reads set chat_messages = chat_messages + 1 where member_id = v_member and day = v_day;

  if v_chat.id is null then
    insert into public.pairing_chats (member_id) values (v_member) returning * into v_chat;
  end if;

  return json_build_object(
    'id', v_chat.id, 'cellar', v_chat.cellar, 'history', v_chat.history, 'user_messages', v_chat.user_messages,
    'member_id', v_member,
    'member', (select name from public.members where id = v_member),
    'others', coalesce((select json_agg(name order by name, id) from public.members
                        where household_id = v_household and id <> v_member), '[]'::json));
end $$;

-- ---------------------------------------------------------------- read RPCs
-- Listings show only the caller's household: a wine is listed by the household's own live events, never by the
-- whole catalog ("has events and not withdrawn" for one household is "has a live event"). get_wine and
-- pairing_wine_details show the shared facts of any catalog wine; events, reviews, wishes, tastings and stock are
-- the caller's household's. Replaces the minimal patch of list_wines, list_inventory and pairing_cellar above.
-- create or replace keeps every existing grant.

create or replace function public.list_wines(p_include_finished boolean default false)
returns table (wine_id uuid, producer text, name text, vintage int, color text, country text,
               region text, appellation text, in_stock int, specs_verified boolean,
               label_photo_path text, label_photo_kind text, last_purchase_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
declare v_household uuid := private.current_household_id();
begin
  return query
    select w.id, w.producer, w.name, w.vintage, w.color, w.country, w.region, w.appellation,
           s.in_stock, w.specs_verified, w.label_photo_path, w.label_photo_kind, s.last_purchase_at
    from (select e.wine_id, sum(e.qty_delta)::int as in_stock,
                 max(e.occurred_at) filter (where e.type = 'purchase') as last_purchase_at
          from public.events e
          where e.household_id = v_household and e.undone_at is null
          group by e.wine_id) s
    join public.wines w on w.id = s.wine_id
    where w.merged_into is null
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
declare
  v_household uuid := private.current_household_id();
  v_year int := extract(year from now())::int;
begin
  return query
    select w.id, w.producer, w.name, w.vintage, w.color, w.region, s.in_stock, w.drink_from, w.drink_until
    from (select e.wine_id, sum(e.qty_delta)::int as in_stock
          from public.events e
          where e.household_id = v_household and e.undone_at is null
          group by e.wine_id) s
    join public.wines w on w.id = s.wine_id
    where w.merged_into is null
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

create or replace function public.list_wishes()
returns table (wish_id uuid, wine_id uuid, producer text, name text, vintage int, color text, region text,
               label_photo_path text, label_photo_kind text, ref_price numeric, ref_price_source text,
               ref_price_url text, note text, added_by text, created_at timestamptz, in_stock int)
language plpgsql stable security definer set search_path = '' as $$
declare v_household uuid := private.current_household_id();
begin
  return query
    select s.id, w.id, w.producer, w.name, w.vintage, w.color, w.region, w.label_photo_path, w.label_photo_kind,
           w.ref_price, w.ref_price_source, w.ref_price_url, s.note, m.name, s.created_at,
           private.household_stock(w.id, v_household)
    from public.wishes s
    join public.wines w on w.id = s.wine_id
    join public.members m on m.id = s.member_id
    where s.household_id = v_household and s.closed_at is null
    order by s.created_at desc, s.id desc;
end $$;

create or replace function public.list_drunk(p_before timestamptz default null, p_limit int default 50)
returns table (kind text, id uuid, wine_id uuid, producer text, name text, vintage int, color text,
               label_photo_path text, label_photo_kind text, drunk_at timestamptz, member_name text,
               rating smallint, mine boolean)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_member uuid := private.current_member_id();
  v_household uuid := private.current_household_id();
begin
  return query
    select d.kind, d.id, w.id, w.producer, w.name, w.vintage, w.color, w.label_photo_path, w.label_photo_kind,
           d.drunk_at, m.name, d.rating, d.member_id = v_member
    from (
      select 'cellar'::text as kind, e.id, e.wine_id, e.member_id, e.occurred_at as drunk_at,
             coalesce(
               (select r.rating from public.reviews r
                 where r.event_id = e.id and r.member_id = e.member_id and r.household_id = v_household),
               (select r.rating from public.reviews r
                 where r.wine_id = e.wine_id and r.member_id = e.member_id and r.event_id is null
                   and r.household_id = v_household)) as rating
      from public.events e
      where e.household_id = v_household and e.type = 'consume' and e.undone_at is null
      union all
      select 'elsewhere'::text, t.id, t.wine_id, t.member_id, t.drunk_at,
             (select r.rating from public.reviews r
               where r.wine_id = t.wine_id and r.member_id = t.member_id and r.event_id is null
                 and r.household_id = v_household)
      from public.tastings t
      where t.household_id = v_household and t.undone_at is null
    ) d
    join public.wines w on w.id = d.wine_id
    join public.members m on m.id = d.member_id
    where d.drunk_at < coalesce(p_before, 'infinity'::timestamptz)
    order by d.drunk_at desc, d.id desc
    limit greatest(1, least(coalesce(p_limit, 50), 100));
end $$;

-- edits are the shared history: a member of another household is named "Toinen talous".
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

create or replace function public.pairing_cellar()
returns table (wine_id uuid, producer text, name text, vintage int, color text, country text, region text,
               appellation text, grapes jsonb, drink_from int, drink_until int, in_stock int,
               label_photo_path text, label_photo_kind text, style text, pairings text[], ratings jsonb)
language plpgsql stable security definer set search_path = '' as $$
declare v_household uuid := private.current_household_id();
begin
  return query
    select w.id, w.producer, w.name, w.vintage, w.color, w.country, w.region, w.appellation, w.grapes,
           w.drink_from, w.drink_until, s.in_stock, w.label_photo_path, w.label_photo_kind, w.style, w.pairings,
           -- each household member's most recent rating (reviews whose event is undone left out, as in get_wine)
           coalesce((
             select jsonb_agg(jsonb_build_object('by', l.name, 'rating', l.rating) order by l.name, l.member_id)
             from (select distinct on (r.member_id) r.member_id, m.name, r.rating
                   from public.reviews r
                   join public.members m on m.id = r.member_id
                   left join public.events e on e.id = r.event_id
                   where r.wine_id = w.id and r.household_id = v_household and r.rating is not null
                     and (r.event_id is null or e.undone_at is null)
                   order by r.member_id, r.created_at desc, r.id desc) l), '[]'::jsonb)
    from (select e.wine_id, sum(e.qty_delta)::int as in_stock
          from public.events e
          where e.household_id = v_household and e.undone_at is null
          group by e.wine_id) s
    join public.wines w on w.id = s.wine_id
    where w.merged_into is null
      and s.in_stock > 0
    order by w.id;
end $$;

create or replace function public.pairing_wine_details(p_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_household uuid := private.current_household_id();
begin
  if p_ids is null or cardinality(p_ids) not between 1 and 8 then
    raise exception 'invalid_value' using errcode = 'P0001', detail = 'ids';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'wine_id', w.id, 'style', w.style, 'pairings', to_jsonb(w.pairings), 'description', w.description,
             'abv', w.abv, 'ref_price', w.ref_price, 'ref_price_currency', w.ref_price_currency,
             'drink_from', w.drink_from, 'drink_until', w.drink_until,
             'in_stock', private.household_stock(w.id, v_household),
             'reviews', coalesce((
               select jsonb_agg(jsonb_build_object('by', m.name, 'rating', r.rating, 'note', r.note, 'at', r.created_at)
                                order by r.created_at desc, r.id desc)
               from public.reviews r
               join public.members m on m.id = r.member_id
               left join public.events e on e.id = r.event_id
               where r.wine_id = w.id and r.household_id = v_household
                 and (r.event_id is null or e.undone_at is null)), '[]'::jsonb),
             'last_drunk_at', (select max(e.occurred_at) from public.events e
                               where e.wine_id = w.id and e.household_id = v_household
                                 and e.type = 'consume' and e.undone_at is null))
           order by i.ord)
    from (select u.id, min(u.ord) as ord from unnest(p_ids) with ordinality as u(id, ord) group by u.id) i
    join public.wines w on w.id = i.id and w.merged_into is null), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------- catalog writes
-- update_wine and merge_wines change the shared wine for any member. An identity edit (producer, name or vintage)
-- on a wine another household has rows on is refused with shared_identity, before anything changes. merge_wines
-- moves every household's rows, each staying in its household; the response is the caller's household's.
-- create or replace keeps the existing grants.
create or replace function public.update_wine(p_wine_id uuid, p_changes jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid := private.current_member_id();
  v_household uuid := private.current_household_id();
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

-- As before, but per household: a duplicate's open wish yields only to an open wish of its own household on the
-- target, and a yielding wish of another household is closed by nobody (the caller is not its member).
-- in_stock is the caller's household stock (private.stock_of).
create or replace function public.merge_wines(p_duplicate_id uuid, p_target_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid := private.current_member_id();
  v_household uuid := private.current_household_id();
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

  -- Only wine_id changes: every row keeps its household_id.
  update public.events set wine_id = p_target_id where wine_id = p_duplicate_id;
  update public.reviews r set wine_id = p_target_id
  where r.wine_id = p_duplicate_id
    and (r.event_id is not null
         or not exists (select 1 from public.reviews t
                        where t.wine_id = p_target_id and t.member_id = r.member_id and t.event_id is null));
  update public.tastings set wine_id = p_target_id where wine_id = p_duplicate_id;
  update public.wishes d
  set closed_at = now(), closed_by = case when d.household_id = v_household then v_member end,
      closed_reason = 'removed'
  where d.wine_id = p_duplicate_id and d.closed_at is null
    and exists (select 1 from public.wishes o
                where o.wine_id = p_target_id and o.household_id = d.household_id and o.closed_at is null);
  update public.wishes set wine_id = p_target_id where wine_id = p_duplicate_id;
  update public.wines t set label_photo_path = d.label_photo_path, label_photo_kind = d.label_photo_kind
  from public.wines d
  where t.id = p_target_id and d.id = p_duplicate_id and t.label_photo_path is null;
  update public.wines set merged_into = p_target_id where id = p_duplicate_id;
  insert into public.wine_edits (wine_id, member_id, field, old_value, new_value)
  values (p_duplicate_id, v_member, 'merged_into', 'null'::jsonb, to_jsonb(p_target_id));

  return jsonb_build_object('target_id', p_target_id, 'in_stock', private.stock_of(p_target_id));
end $$;
