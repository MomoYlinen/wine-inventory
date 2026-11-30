-- Stock RPCs: add (existing wine), drink, adjust, undo.

-- Events inside one transaction need distinct, ordered timestamps for "latest".
alter table public.events alter column created_at set default clock_timestamp();

create or replace function private.lock_wine(p_wine_id uuid) returns void
language plpgsql set search_path = '' as $$
declare v_merged uuid;
begin
  select merged_into into v_merged from public.wines where id = p_wine_id for update;
  if not found then
    raise exception 'wine_not_found' using errcode = 'P0001';
  end if;
  if v_merged is not null then
    raise exception 'wine_merged' using errcode = 'P0001';
  end if;
end $$;

create or replace function private.stock_of(p_wine_id uuid) returns int
language sql stable set search_path = '' as $$
  select coalesce(sum(qty_delta), 0)::int from public.events
  where wine_id = p_wine_id and undone_at is null
$$;

create or replace function private.check_rating(p_rating int) returns void
language plpgsql immutable set search_path = '' as $$
begin
  if p_rating is not null and (p_rating < 1 or p_rating > 5) then
    raise exception 'invalid_rating' using errcode = 'P0001';
  end if;
end $$;

create or replace function private.blank(p text) returns boolean
language sql immutable set search_path = '' as $$ select p is null or length(trim(p)) = 0 $$;

-- ---------------------------------------------------------------- add_bottles
-- Existing-wine path only; the new-wine path is added in the lookup migration.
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
declare v_member uuid := private.current_member_id();
begin
  if p_quantity is null or p_quantity < 1 or p_quantity > 48 then
    raise exception 'invalid_quantity' using errcode = 'P0001';
  end if;
  if p_wine_id is null then
    raise exception 'wine_not_found' using errcode = 'P0001';
  end if;
  perform private.lock_wine(p_wine_id);
  insert into public.events (wine_id, member_id, type, qty_delta, price, currency, store)
  values (p_wine_id, v_member, 'purchase', p_quantity, p_price,
          case when p_price is null then null else coalesce(p_currency, 'EUR') end, p_store);
  return jsonb_build_object('status', 'added', 'wine_id', p_wine_id, 'in_stock', private.stock_of(p_wine_id));
end $$;

-- ---------------------------------------------------------------- drink_bottle
create or replace function public.drink_bottle(
  p_wine_id uuid,
  p_rating int default null,
  p_note text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid := private.current_member_id();
  v_event uuid;
begin
  perform private.check_rating(p_rating);
  perform private.lock_wine(p_wine_id);
  if private.stock_of(p_wine_id) < 1 then
    raise exception 'out_of_stock' using errcode = 'P0001';
  end if;
  insert into public.events (wine_id, member_id, type, qty_delta)
  values (p_wine_id, v_member, 'consume', -1)
  returning id into v_event;
  if p_rating is not null or not private.blank(p_note) then
    insert into public.reviews (wine_id, member_id, event_id, rating, note)
    values (p_wine_id, v_member, v_event, p_rating, nullif(trim(p_note), ''));
  end if;
  return jsonb_build_object('event_id', v_event, 'in_stock', private.stock_of(p_wine_id));
end $$;

-- ---------------------------------------------------------------- adjust_stock
create or replace function public.adjust_stock(p_wine_id uuid, p_delta int, p_note text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_member uuid := private.current_member_id();
begin
  if private.blank(p_note) then
    raise exception 'note_required' using errcode = 'P0001';
  end if;
  if p_delta is null or p_delta = 0 then
    raise exception 'invalid_quantity' using errcode = 'P0001';
  end if;
  perform private.lock_wine(p_wine_id);
  if private.stock_of(p_wine_id) + p_delta < 0 then
    raise exception 'stock_would_go_negative' using errcode = 'P0001';
  end if;
  insert into public.events (wine_id, member_id, type, qty_delta, note)
  values (p_wine_id, v_member, 'adjust', p_delta, trim(p_note));
  return jsonb_build_object('in_stock', private.stock_of(p_wine_id));
end $$;

-- ---------------------------------------------------------------- undo_last
create or replace function public.undo_last() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid := private.current_member_id();
  v_ev public.events;
begin
  select * into v_ev from public.events
  where member_id = v_member and undone_at is null
  order by created_at desc, id desc
  limit 1
  for update;
  if not found then
    raise exception 'nothing_to_undo' using errcode = 'P0001';
  end if;
  perform 1 from public.wines where id = v_ev.wine_id for update;
  if private.stock_of(v_ev.wine_id) - v_ev.qty_delta < 0 then
    raise exception 'undo_would_go_negative' using errcode = 'P0001';
  end if;
  update public.events set undone_at = now() where id = v_ev.id;
  return jsonb_build_object(
    'undone', jsonb_build_object('type', v_ev.type, 'wine_id', v_ev.wine_id, 'qty_delta', v_ev.qty_delta),
    'in_stock', private.stock_of(v_ev.wine_id));
end $$;

-- ---------------------------------------------------------------- grants
revoke all on function public.add_bottles(int, uuid, jsonb, boolean, numeric, text, text) from public, anon;
revoke all on function public.drink_bottle(uuid, int, text) from public, anon;
revoke all on function public.adjust_stock(uuid, int, text) from public, anon;
revoke all on function public.undo_last() from public, anon;
grant execute on function public.add_bottles(int, uuid, jsonb, boolean, numeric, text, text) to authenticated;
grant execute on function public.drink_bottle(uuid, int, text) to authenticated;
grant execute on function public.adjust_stock(uuid, int, text) to authenticated;
grant execute on function public.undo_last() to authenticated;
