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
