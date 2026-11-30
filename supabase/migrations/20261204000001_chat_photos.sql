-- Photos in the pairing chat: a per-conversation photo counter, and a stored-size allowance of 700000 bytes
-- per photo on top of the text-only caps (300000 at open, 400000 at save).

alter table public.pairing_chats add column photos smallint not null default 0;

drop function public.pairing_chat_open(uuid);
drop function public.pairing_chat_save(uuid, uuid, jsonb, json);

-- ---------------------------------------------------------------- pairing_chat_open
-- Starts or continues a chat and counts one message for today. Every member's chats idle for 24 hours are deleted first.
-- p_photo: the message about to be sent carries a photo; refused when the chat already holds four.
-- Returns json so the history comes back exactly as it was saved.
create function public.pairing_chat_open(p_id uuid default null, p_photo boolean default false) returns json
language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid := private.current_member_id();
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
    'others', coalesce((select json_agg(name order by name, id) from public.members where id <> v_member), '[]'::json));
end $$;

-- ---------------------------------------------------------------- pairing_chat_save (service role)
create function public.pairing_chat_save(p_id uuid, p_member_id uuid, p_cellar jsonb, p_history json,
                                         p_photo boolean default false)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_photos smallint;
begin
  if p_history is null then
    raise exception 'invalid_value' using errcode = 'P0001', detail = 'history';
  end if;
  select photos into v_photos from public.pairing_chats where id = p_id and member_id = p_member_id for update;
  if not found then
    raise exception 'chat_not_found' using errcode = 'P0001';
  end if;
  v_photos := v_photos + (case when p_photo then 1 else 0 end);
  if v_photos > 4 or octet_length(p_history::text) > 400000 + v_photos * 700000 then
    raise exception 'chat_too_long' using errcode = 'P0001';
  end if;
  update public.pairing_chats
  set cellar = coalesce(cellar, p_cellar), history = p_history, user_messages = user_messages + 1,
      photos = v_photos, updated_at = now()
  where id = p_id and member_id = p_member_id;
end $$;

-- ---------------------------------------------------------------- grants
revoke all on function public.pairing_chat_open(uuid, boolean) from public, anon;
revoke all on function public.pairing_chat_save(uuid, uuid, jsonb, json, boolean) from public, anon, authenticated;
grant execute on function public.pairing_chat_open(uuid, boolean) to authenticated;
grant execute on function public.pairing_chat_save(uuid, uuid, jsonb, json, boolean) to service_role;
