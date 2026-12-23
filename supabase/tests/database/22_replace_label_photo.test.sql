begin;
\ir _helpers.psql
select plan(12);

create temp table ids (a uuid, w uuid, d uuid);
grant select, update on ids to anon, authenticated, service_role;
insert into ids (a) values (tests.create_member('Alice'));
select tests.act_as((select a from ids));
update ids set
  w = ((public.add_bottles(1, null, '{"producer":"Studio Wine","color":"red","vintage":2020}'::jsonb, true))->>'wine_id')::uuid,
  d = ((public.add_bottles(1, null, '{"producer":"Studio Wine Double","color":"red","vintage":2020}'::jsonb, true))->>'wine_id')::uuid;

select throws_ok($$ select public.replace_label_photo((select w from ids), 'x.webp', (select a from ids), 'web', null) $$,
  '42501', null, 'members cannot call it');

select tests.act_as_postgres();
set local role service_role;
select is(public.replace_label_photo((select w from ids), 'one.webp', (select a from ids), 'web', null), true,
  'a wine that still has no photo gets it');
select is(public.replace_label_photo((select w from ids), 'late.webp', (select a from ids), 'web', null), false,
  'a wine that got a photo meanwhile keeps it');
select is(public.replace_label_photo((select w from ids), 'late.webp', (select a from ids), 'web', 'other.jpg'), false,
  'so does a wine whose photo was changed');
select is(public.replace_label_photo((select w from ids), 'two.webp', (select a from ids), 'web', 'one.webp'), true,
  'the photo it had at the start is replaced');
select throws_ok($$ select public.replace_label_photo(gen_random_uuid(), 'x.webp', (select a from ids), 'web', null) $$,
  'P0001', 'wine_not_found', 'an unknown wine is refused');

select tests.act_as_postgres();
select is((select label_photo_path from public.wines where id = (select w from ids)), 'two.webp', 'the last one stored is shown');
select is((select label_photo_kind from public.wines where id = (select w from ids)), 'web', 'with its kind');
select is((select count(*)::int from public.wine_edits where wine_id = (select w from ids) and field = 'label_photo_path'
           and member_id = (select a from ids)), 2, 'each change is logged, the refused ones are not');

select tests.act_as((select a from ids));
select lives_ok($$ select public.merge_wines((select d from ids), (select w from ids)) $$, 'the double is merged away');
select tests.act_as_postgres();
set local role service_role;
select is(public.replace_label_photo((select d from ids), 'x.webp', (select a from ids), 'web', null), false,
  'a wine that was merged away gets nothing');
select tests.act_as_postgres();
select is((select label_photo_path from public.wines where id = (select w from ids)), 'two.webp', 'and the wine it went into keeps its own');

select * from finish();
rollback;
