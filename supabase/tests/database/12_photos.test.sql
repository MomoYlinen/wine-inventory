begin;
\ir _helpers.psql
select plan(21);

create temp table ids (a uuid, n uuid, w uuid);
grant select, update on ids to anon, authenticated, service_role;
insert into ids (a, n) values (tests.create_member('Alice'), tests.create_non_member());
select tests.act_as((select a from ids));
update ids set w = ((public.add_bottles(2, null, '{"producer":"Photo Kind Wine","color":"red","vintage":2020}'::jsonb, true))->>'wine_id')::uuid;

-- set_label_photo with a kind (service role only)
select tests.act_as_postgres();
set local role service_role;
select public.set_label_photo((select w from ids), (select w::text || '-1.jpg' from ids), (select a from ids), 'web');
select tests.act_as((select a from ids));
select is(public.get_wine((select w from ids)) #>> '{wine,label_photo_kind}', 'web', 'the kind is stored and returned by get_wine');
select is((select label_photo_kind from public.list_wines() where wine_id = (select w from ids)), 'web', 'list_wines returns the kind');

select tests.act_as_postgres();
set local role service_role;
select public.set_label_photo((select w from ids), (select w::text || '-2.jpg' from ids), (select a from ids));
select tests.act_as_postgres();
select is((select label_photo_kind from public.wines where id = (select w from ids)), null, 'without p_kind the kind is null');
set local role service_role;
select throws_ok($$ select public.set_label_photo((select w from ids), 'x.jpg', (select a from ids), 'logo') $$,
  '23514', null, 'an unknown kind violates the check');
select public.set_label_photo((select w from ids), (select w::text || '-3.jpg' from ids), (select a from ids), 'own');

-- clear_label_photo
select tests.act_as((select a from ids));
select is(public.clear_label_photo((select w from ids)),
  jsonb_build_object('path', (select w::text || '-3.jpg' from ids), 'kind', 'own'), 'clear returns the old path and kind');
select tests.act_as_postgres();
select is((select label_photo_path from public.wines where id = (select w from ids)), null, 'the path is cleared');
select is((select label_photo_kind from public.wines where id = (select w from ids)), null, 'the kind is cleared');
select is((select count(*)::int from public.wine_edits where wine_id = (select w from ids) and field = 'label_photo_path'
           and old_value = to_jsonb((select w::text || '-3.jpg' from ids)) and new_value = 'null'::jsonb),
  1, 'clearing is logged with the old path');

-- restore_label_photo
select tests.act_as((select a from ids));
select lives_ok($$ select public.restore_label_photo((select w from ids), (select w::text || '-3.jpg' from ids), 'own') $$,
  'a file of this wine can be restored');
select is(public.get_wine((select w from ids)) #>> '{wine,label_photo_path}', (select w::text || '-3.jpg' from ids), 'the path is back');
select is(public.get_wine((select w from ids)) #>> '{wine,label_photo_kind}', 'own', 'the kind is back');
select lives_ok($$ select public.restore_label_photo((select w from ids), (select w::text || '.png' from ids), null) $$,
  'an old-style file name of this wine is accepted');
select throws_ok($$ select public.restore_label_photo((select w from ids), 'other.jpg', 'own') $$,
  'P0001', 'invalid_value', 'a file that is not this wine''s is refused');
select throws_ok($$ select public.restore_label_photo((select w from ids), (select w::text || '-3.jpg' from ids), 'logo') $$,
  'P0001', 'invalid_value', 'an unknown kind is refused');

-- access
select tests.act_as_anon();
select throws_ok($$ select public.clear_label_photo((select w from ids)) $$, '42501', null, 'anon cannot clear');
select tests.act_as_user((select n from ids));
select throws_ok($$ select public.clear_label_photo((select w from ids)) $$, 'P0001', 'not_a_member', 'a non-member cannot clear');
select throws_ok($$ select public.restore_label_photo((select w from ids), (select w::text || '-3.jpg' from ids), 'own') $$,
  'P0001', 'not_a_member', 'a non-member cannot restore');

-- count_photo_fetch
select tests.act_as((select a from ids));
select is(public.count_photo_fetch(), 1, 'first fetch of the day returns 1');
select tests.act_as_postgres();
update public.label_reads set photo_fetches = 30 where member_id = (select a from ids);
select tests.act_as((select a from ids));
select throws_ok($$ select public.count_photo_fetch() $$, 'P0001', 'fetch_limit', 'the 31st fetch raises fetch_limit');
select tests.act_as_postgres();
select is((select photo_fetches from public.label_reads where member_id = (select a from ids)), 30, 'the count stays 30');

-- whole years for the drinking window
select tests.act_as((select a from ids));
select throws_ok($$ select public.update_wine((select w from ids), '{"drink_from":2019.5}'::jsonb) $$,
  'P0001', 'invalid_value', 'a drinking-window year must be a whole number');

select * from finish();
rollback;
