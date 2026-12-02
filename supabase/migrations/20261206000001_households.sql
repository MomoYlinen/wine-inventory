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
