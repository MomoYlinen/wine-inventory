begin;
\ir _helpers.psql
select plan(24);

select has_table('public', 'households', 'households table exists');
select col_not_null('public', t, 'household_id', t || '.household_id is not null')
from unnest(array['members', 'events', 'reviews', 'wishes', 'tastings', 'photo_upload_tokens',
                  'label_reads', 'pairing_chats']) as t;

create temp table ids (a uuid, a2 uuid, b uuid, ha uuid, hb uuid, wine uuid, ev uuid, ev_b uuid, n uuid);
grant select on ids to anon, authenticated;
insert into ids (b, hb) select tests.create_member('Bea', h), h from (select tests.create_household('B') as h) x;
update ids set a = tests.create_member('Alice'), a2 = tests.create_member('Anna'), n = tests.create_non_member();
update ids set ha = (select household_id from public.members where id = a);
insert into public.wines (producer, name, vintage, color) values ('P', 'W', 2020, 'red');
update ids set wine = (select id from public.wines where producer = 'P' and name = 'W');
insert into public.events (wine_id, member_id, type, qty_delta)
  select wine, a, 'purchase', 1 from ids;
insert into public.events (wine_id, member_id, type, qty_delta)
  select wine, b, 'purchase', 1 from ids;
update ids set ev = (select id from public.events where member_id = a),
               ev_b = (select id from public.events where member_id = b);

select is((select household_id from public.members where id = (select a from ids)),
          (select household_id from public.members where id = (select a2 from ids)),
  'two members created with no household share one');
select isnt((select household_id from public.members where id = (select b from ids)), (select ha from ids),
  'a member created with another household is in it');

select throws_ok(
  $$ insert into public.events (wine_id, member_id, household_id, type, qty_delta)
     select wine, a, hb, 'purchase', 1 from ids $$,
  '23503', null, 'an event with the wrong household for its member is refused');
select is((select household_id from public.events where id = (select ev from ids)), (select ha from ids),
  'an event inserted with no household gets the member''s household');
select throws_ok(
  $$ update public.members set household_id = (select hb from ids) where id = (select a from ids) $$,
  'P0001', 'household_fixed', 'a member''s household cannot change');
select throws_ok(
  $$ insert into public.reviews (wine_id, member_id, event_id, rating)
     select wine, a, ev_b, 4 from ids $$,
  '23503', null, 'a review of another household''s event is refused');
select lives_ok(
  $$ insert into public.reviews (wine_id, member_id, event_id, rating)
     select wine, a, ev, 4 from ids $$,
  'a review of the own household''s event is allowed');

select lives_ok(
  $$ insert into public.wishes (wine_id, member_id) select wine, a from ids;
     insert into public.wishes (wine_id, member_id) select wine, b from ids $$,
  'two households can each have an open wish for a wine');
select throws_ok(
  $$ insert into public.wishes (wine_id, member_id) select wine, a2 from ids $$,
  '23505', null, 'two open wishes for a wine in one household are refused');
select throws_ok(
  $$ update public.wishes set closed_at = now(), closed_by = (select b from ids), closed_reason = 'bought',
       closed_by_event = (select ev from ids)
     where member_id = (select b from ids) $$,
  '23503', 'insert or update on table "wishes" violates foreign key constraint "wishes_event_household_fk"',
  'a wish closed by another household''s event is refused');
select throws_ok(
  $$ update public.wishes set closed_at = now(), closed_by = (select a from ids), closed_reason = 'bought',
       closed_by_event = (select ev_b from ids)
     where member_id = (select b from ids) $$,
  '23503', 'insert or update on table "wishes" violates foreign key constraint "wishes_closed_by_household_fk"',
  'a wish closed by another household''s member is refused');

select tests.act_as((select a from ids));
select is(private.current_household_id(), (select ha from ids), 'current_household_id is the member''s household');
select is((select count(*)::int from public.households), 1, 'a member sees only their household');
select tests.act_as_user((select n from ids));
select throws_ok($$ select private.current_household_id() $$, 'P0001', 'not_a_member',
  'a non-member gets not_a_member');
select tests.act_as((select a from ids));
select throws_ok($$ insert into public.households (name) values ('X') $$, '42501', null,
  'a member cannot create a household');

select * from finish();
rollback;
