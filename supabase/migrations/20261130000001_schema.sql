-- Wine inventory: tables, stock view, RLS, labels bucket.

create extension if not exists pg_trgm with schema extensions;
create extension if not exists unaccent with schema extensions;

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to anon, authenticated, service_role;

-- Normalise text for matching: unaccent, lowercase, collapse whitespace.
create or replace function private.norm(p text) returns text
language sql immutable parallel safe set search_path = '' as $$
  select trim(regexp_replace(lower(extensions.unaccent('extensions.unaccent'::regdictionary, coalesce(p, ''))), '\s+', ' ', 'g'))
$$;

-- ---------------------------------------------------------------- tables

create table public.members (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users (id) on delete restrict,
  name text not null,
  created_at timestamptz not null default now()
);

create table public.wines (
  id uuid primary key default gen_random_uuid(),
  producer text not null check (length(trim(producer)) > 0),
  name text not null default '',
  vintage int,
  color text not null check (color in ('red', 'white', 'rosé', 'sparkling', 'sweet', 'orange')),
  country text,
  region text,
  appellation text,
  grapes jsonb not null default '[]'::jsonb,
  abv numeric(4, 1) check (abv between 0 and 25),
  style text,
  drink_from int,
  drink_until int,
  pairings text[] not null default '{}',
  description text,
  specs_verified boolean not null default false,
  label_photo_path text,
  merged_into uuid references public.wines (id),
  identity_key text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index wines_identity_key_uniq on public.wines (identity_key) where merged_into is null;
create index wines_norm_trgm on public.wines
  using gin ((private.norm(producer || ' ' || name)) extensions.gin_trgm_ops);

create table public.events (
  id uuid primary key default gen_random_uuid(),
  wine_id uuid not null references public.wines (id),
  member_id uuid not null references public.members (id),
  type text not null check (type in ('purchase', 'consume', 'adjust')),
  qty_delta int not null check (qty_delta <> 0),
  price numeric(10, 2) check (price >= 0),
  currency text,
  store text,
  note text,
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  undone_at timestamptz
);
create index events_wine_idx on public.events (wine_id);
create index events_member_idx on public.events (member_id, created_at desc);

create table public.reviews (
  id uuid primary key default gen_random_uuid(),
  wine_id uuid not null references public.wines (id),
  member_id uuid not null references public.members (id),
  event_id uuid references public.events (id),
  rating smallint check (rating between 1 and 5),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index reviews_event_member_uniq on public.reviews (event_id, member_id) where event_id is not null;
create unique index reviews_general_uniq on public.reviews (wine_id, member_id) where event_id is null;

create table public.wine_edits (
  id uuid primary key default gen_random_uuid(),
  wine_id uuid not null references public.wines (id),
  member_id uuid not null references public.members (id),
  field text not null,
  old_value jsonb,
  new_value jsonb,
  created_at timestamptz not null default now()
);
create index wine_edits_wine_idx on public.wine_edits (wine_id, created_at desc);

create table public.photo_upload_tokens (
  token text primary key,
  wine_id uuid not null references public.wines (id),
  member_id uuid not null references public.members (id),
  expires_at timestamptz not null,
  used_at timestamptz
);

-- ---------------------------------------------------------------- wines trigger

create or replace function private.wines_before_write() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.vintage is not null
     and (new.vintage < 1900 or new.vintage > extract(year from now())::int + 1) then
    raise exception 'invalid_vintage' using errcode = 'P0001';
  end if;
  new.name := coalesce(new.name, '');
  new.identity_key := private.norm(new.producer) || '|' || private.norm(new.name) || '|'
                      || coalesce(new.vintage::text, 'NV');
  new.updated_at := now();
  return new;
end $$;

create trigger wines_before_write before insert or update on public.wines
  for each row execute function private.wines_before_write();

-- ---------------------------------------------------------------- stock view

create view public.wine_stock with (security_invoker = true) as
  select w.id as wine_id,
         coalesce(sum(e.qty_delta) filter (where e.undone_at is null), 0)::int as in_stock
  from public.wines w
  left join public.events e on e.wine_id = w.id
  group by w.id;

-- ---------------------------------------------------------------- membership

create or replace function private.is_member() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.members where user_id = auth.uid())
$$;

create or replace function private.current_member_id() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare v_id uuid;
begin
  select id into v_id from public.members where user_id = auth.uid();
  if v_id is null then
    raise exception 'not_a_member' using errcode = 'P0001';
  end if;
  return v_id;
end $$;

revoke all on all functions in schema private from public;
grant execute on function private.is_member() to anon, authenticated;
grant execute on function private.current_member_id() to authenticated;
grant execute on function private.norm(text) to anon, authenticated, service_role;

-- ---------------------------------------------------------------- RLS
-- Read-only for household members. All writes go through RPCs (security definer).

do $$
declare t text;
begin
  foreach t in array array['members', 'wines', 'events', 'reviews', 'wine_edits', 'photo_upload_tokens'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke insert, update, delete, truncate on public.%I from anon, authenticated', t);
  end loop;
  foreach t in array array['members', 'wines', 'events', 'reviews', 'wine_edits'] loop
    execute format(
      'create policy %I on public.%I for select to authenticated using ((select private.is_member()))',
      'members can read ' || t, t);
  end loop;
end $$;

revoke all on public.photo_upload_tokens from anon, authenticated;

-- ---------------------------------------------------------------- storage

insert into storage.buckets (id, name, public) values ('labels', 'labels', false)
on conflict (id) do nothing;

create policy "members can read labels" on storage.objects
  for select to authenticated
  using (bucket_id = 'labels' and (select private.is_member()));
