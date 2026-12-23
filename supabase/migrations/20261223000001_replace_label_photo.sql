-- The automatic studio photo takes a minute or two to find. It is stored only when nobody has touched the
-- wine's photo, or corrected which wine it is, since the search began.

-- Changes whenever the wine's photo is set, removed or put back (also when the same photo comes back), when
-- the wine is merged away, and when its producer, name or colour is corrected.
create function public.label_photo_version(p_wine_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select md5(jsonb_build_array(
    w.label_photo_path, w.merged_into, w.producer, w.name, w.color,
    (select count(*) from public.wine_edits e where e.wine_id = w.id and e.field = 'label_photo_path'))::text)
  from public.wines w where w.id = p_wine_id
$$;

create function public.replace_label_photo(p_wine_id uuid, p_path text, p_member_id uuid, p_kind text,
                                           p_version text)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_old text;
  v_merged uuid;
begin
  select label_photo_path, merged_into into v_old, v_merged from public.wines where id = p_wine_id for update;
  if not found then
    raise exception 'wine_not_found' using errcode = 'P0001';
  end if;
  if v_merged is not null or public.label_photo_version(p_wine_id) is distinct from p_version then
    return false;
  end if;
  update public.wines set label_photo_path = p_path, label_photo_kind = p_kind where id = p_wine_id;
  insert into public.wine_edits (wine_id, member_id, field, old_value, new_value)
  values (p_wine_id, p_member_id, 'label_photo_path', to_jsonb(v_old), to_jsonb(p_path));
  return true;
end $$;

revoke all on function public.label_photo_version(uuid) from public, anon, authenticated;
grant execute on function public.label_photo_version(uuid) to service_role;
revoke all on function public.replace_label_photo(uuid, text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.replace_label_photo(uuid, text, uuid, text, text) to service_role;
