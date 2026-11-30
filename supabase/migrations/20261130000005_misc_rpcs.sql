-- Label photo upload tokens and the keep-awake health ping.

create or replace function public.create_photo_upload_token(p_wine_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid := private.current_member_id();
  v_token text := encode(extensions.gen_random_bytes(32), 'hex');
begin
  perform private.lock_wine(p_wine_id);
  insert into public.photo_upload_tokens (token, wine_id, member_id, expires_at)
  values (v_token, p_wine_id, v_member, now() + interval '30 minutes');
  return v_token;
end $$;

create or replace function public.consume_photo_upload_token(p_token text)
returns table (wine_id uuid, member_id uuid)
language plpgsql security definer set search_path = '' as $$
declare v_row public.photo_upload_tokens;
begin
  select * into v_row from public.photo_upload_tokens t where t.token = p_token for update;
  if not found or v_row.used_at is not null or v_row.expires_at < now() then
    raise exception 'invalid_token' using errcode = 'P0001';
  end if;
  update public.photo_upload_tokens t set used_at = now() where t.token = p_token;
  return query select v_row.wine_id, v_row.member_id;
end $$;

create or replace function public.set_label_photo(p_wine_id uuid, p_path text, p_member_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_old text;
begin
  select label_photo_path into v_old from public.wines where id = p_wine_id for update;
  if not found then
    raise exception 'wine_not_found' using errcode = 'P0001';
  end if;
  update public.wines set label_photo_path = p_path where id = p_wine_id;
  insert into public.wine_edits (wine_id, member_id, field, old_value, new_value)
  values (p_wine_id, p_member_id, 'label_photo_path', to_jsonb(v_old), to_jsonb(p_path));
end $$;

create or replace function public.health_ping() returns timestamptz
language plpgsql security definer set search_path = '' as $$
begin
  perform count(*) from public.members;
  return now();
end $$;

revoke all on function public.create_photo_upload_token(uuid) from public, anon;
grant execute on function public.create_photo_upload_token(uuid) to authenticated;

revoke all on function public.consume_photo_upload_token(text) from public, anon, authenticated;
revoke all on function public.set_label_photo(uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.consume_photo_upload_token(text) to service_role;
grant execute on function public.set_label_photo(uuid, text, uuid) to service_role;

revoke all on function public.health_ping() from public;
grant execute on function public.health_ping() to anon, authenticated, service_role;
