-- Per-member daily counter for label reads (the paid reader call). RLS on, no policies, no grants:
-- only count_label_read() touches it.
create table public.label_reads (
  member_id uuid not null references public.members (id),
  day date not null,
  count int not null default 0,
  primary key (member_id, day)
);
alter table public.label_reads enable row level security;
revoke all on table public.label_reads from anon, authenticated;

-- Counts one read for the caller today (UTC) and returns the new count.
-- Raises read_limit (and does not increment) once the day's 60 reads are used.
create or replace function public.count_label_read() returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_member uuid := private.current_member_id();
  v_day date := (now() at time zone 'utc')::date;
  v_count int;
begin
  insert into public.label_reads (member_id, day, count) values (v_member, v_day, 0)
  on conflict (member_id, day) do nothing;
  select count into v_count from public.label_reads where member_id = v_member and day = v_day for update;
  if v_count >= 60 then
    raise exception 'read_limit' using errcode = 'P0001';
  end if;
  update public.label_reads set count = count + 1 where member_id = v_member and day = v_day
  returning count into v_count;
  return v_count;
end $$;

revoke all on function public.count_label_read() from public, anon;
grant execute on function public.count_label_read() to authenticated;
