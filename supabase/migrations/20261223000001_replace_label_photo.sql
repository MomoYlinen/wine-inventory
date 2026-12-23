-- The automatic studio photo takes a minute or two to find. It is stored only when the wine's photo is still
-- the one it was when the search began: a photo a member chose, removed or put back meanwhile wins.
create function public.replace_label_photo(p_wine_id uuid, p_path text, p_member_id uuid, p_kind text,
                                           p_expected text)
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
  if v_merged is not null or v_old is distinct from p_expected then
    return false;
  end if;
  update public.wines set label_photo_path = p_path, label_photo_kind = p_kind where id = p_wine_id;
  insert into public.wine_edits (wine_id, member_id, field, old_value, new_value)
  values (p_wine_id, p_member_id, 'label_photo_path', to_jsonb(v_old), to_jsonb(p_path));
  return true;
end $$;

revoke all on function public.replace_label_photo(uuid, text, uuid, text, text) from public, anon, authenticated;
grant execute on function public.replace_label_photo(uuid, text, uuid, text, text) to service_role;
