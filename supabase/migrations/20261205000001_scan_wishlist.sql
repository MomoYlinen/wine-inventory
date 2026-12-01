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
revoke all on function private.has_stock_events(uuid) from public, anon;
grant execute on function private.has_stock_events(uuid) to authenticated;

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
  update public.wishes set closed_at = null, closed_by = null, closed_reason = null, closed_by_event = null
  where id = p_wish_id;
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
