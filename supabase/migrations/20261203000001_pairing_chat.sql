-- Wine-pairing chat: stored conversations (kept 24 hours), a daily message counter, and the readers
-- the chat route uses for the cellar and for wine details.

-- ---------------------------------------------------------------- tables
-- RLS on, no policies, no grants: only the functions below touch it.
create table public.pairing_chats (
  id uuid primary key default gen_random_uuid(),
  member_id uuid not null references public.members (id),
  cellar jsonb,
  -- json, not jsonb: the history goes back to the model exactly as it came, keys in their order
  history json not null default '[]'::json,
  user_messages int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index pairing_chats_member_idx on public.pairing_chats (member_id, updated_at);
alter table public.pairing_chats enable row level security;
revoke all on table public.pairing_chats from anon, authenticated;

alter table public.label_reads add column chat_messages int not null default 0;

-- ---------------------------------------------------------------- pairing_cellar
create function public.pairing_cellar()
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
    join public.wine_stock s on s.wine_id = w.id
    where w.merged_into is null
      and not private.is_withdrawn(w.id)
      and s.in_stock > 0
    order by w.id;
end $$;

-- ---------------------------------------------------------------- pairing_wine_details
create function public.pairing_wine_details(p_ids uuid[]) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.current_member_id();
  if p_ids is null or cardinality(p_ids) not between 1 and 8 then
    raise exception 'invalid_value' using errcode = 'P0001', detail = 'ids';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'wine_id', w.id, 'style', w.style, 'pairings', to_jsonb(w.pairings), 'description', w.description,
             'abv', w.abv, 'ref_price', w.ref_price, 'ref_price_currency', w.ref_price_currency,
             'drink_from', w.drink_from, 'drink_until', w.drink_until, 'in_stock', private.stock_of(w.id),
             'reviews', coalesce((
               select jsonb_agg(jsonb_build_object('by', m.name, 'rating', r.rating, 'note', r.note, 'at', r.created_at)
                                order by r.created_at desc, r.id desc)
               from public.reviews r
               join public.members m on m.id = r.member_id
               left join public.events e on e.id = r.event_id
               where r.wine_id = w.id and (r.event_id is null or e.undone_at is null)), '[]'::jsonb),
             'last_drunk_at', (select max(e.occurred_at) from public.events e
                               where e.wine_id = w.id and e.type = 'consume' and e.undone_at is null))
           order by i.ord)
    from (select u.id, min(u.ord) as ord from unnest(p_ids) with ordinality as u(id, ord) group by u.id) i
    join public.wines w on w.id = i.id and w.merged_into is null), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------- pairing_chat_open
-- Starts or continues a chat and counts one message for today. Every member's chats idle for 24 hours are deleted first.
-- Returns json so the history comes back exactly as it was saved.
create function public.pairing_chat_open(p_id uuid default null) returns json
language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid := private.current_member_id();
  v_day date := (now() at time zone 'utc')::date;
  v_chat public.pairing_chats;
  v_count int;
begin
  delete from public.pairing_chats where updated_at < now() - interval '24 hours';

  select * into v_chat from public.pairing_chats where id = p_id and member_id = v_member for update;
  -- 20 user messages, or a stored history already near the save cap (400000 bytes): no further paid run
  if found and (v_chat.user_messages >= 20 or octet_length(v_chat.history::text) > 300000) then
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
    'others', coalesce((select json_agg(name order by name, id) from public.members where id <> v_member), '[]'::json));
end $$;

-- ---------------------------------------------------------------- pairing_chat_save (service role)
create function public.pairing_chat_save(p_id uuid, p_member_id uuid, p_cellar jsonb, p_history json)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_history is null then
    raise exception 'invalid_value' using errcode = 'P0001', detail = 'history';
  end if;
  if octet_length(p_history::text) > 400000 then
    raise exception 'chat_too_long' using errcode = 'P0001';
  end if;
  update public.pairing_chats
  set cellar = coalesce(cellar, p_cellar), history = p_history, user_messages = user_messages + 1, updated_at = now()
  where id = p_id and member_id = p_member_id;
  if not found then
    raise exception 'chat_not_found' using errcode = 'P0001';
  end if;
end $$;

-- ---------------------------------------------------------------- grants
revoke all on function public.pairing_cellar() from public, anon;
revoke all on function public.pairing_wine_details(uuid[]) from public, anon;
revoke all on function public.pairing_chat_open(uuid) from public, anon;
revoke all on function public.pairing_chat_save(uuid, uuid, jsonb, json) from public, anon, authenticated;
grant execute on function public.pairing_cellar() to authenticated;
grant execute on function public.pairing_wine_details(uuid[]) to authenticated;
grant execute on function public.pairing_chat_open(uuid) to authenticated;
grant execute on function public.pairing_chat_save(uuid, uuid, jsonb, json) to service_role;
