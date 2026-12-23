begin;
\ir _helpers.psql
select plan(17);

create temp table ids (a uuid, w uuid, d uuid, v text);
grant select, update on ids to anon, authenticated, service_role;
insert into ids (a) values (tests.create_member('Alice'));
select tests.act_as((select a from ids));
update ids set
  w = ((public.add_bottles(1, null, '{"producer":"Studio Wine","color":"red","vintage":2020}'::jsonb, true))->>'wine_id')::uuid,
  d = ((public.add_bottles(1, null, '{"producer":"Studio Wine Double","color":"red","vintage":2020}'::jsonb, true))->>'wine_id')::uuid;

select throws_ok($$ select public.replace_label_photo((select w from ids), 'x.webp', (select a from ids), 'web', 'v') $$,
  '42501', null, 'members cannot call it');
select throws_ok($$ select public.label_photo_version((select w from ids)) $$, '42501', null, 'nor read the version');

-- `store` is what a search does at its end, with the version it read when it began (ids.v).
create function pg_temp.store(p_path text) returns boolean language sql as $$
  select public.replace_label_photo((select w from ids), p_path, (select a from ids), 'web', (select v from ids)) $$;
create function pg_temp.begin_search() returns void language sql as $$
  update ids set v = public.label_photo_version(w) $$;

select tests.act_as_postgres();
select pg_temp.begin_search();
select is(pg_temp.store('one.webp'), true, 'a wine that still has no photo gets it');
select is(pg_temp.store('late.webp'), false, 'a wine that got a photo meanwhile keeps it');
select pg_temp.begin_search();
select is(pg_temp.store('two.webp'), true, 'the photo it had at the start is replaced');
select is((select label_photo_path || ' ' || label_photo_kind from public.wines where id = (select w from ids)), 'two.webp web',
  'the last one stored is shown, with its kind');
select is((select count(*)::int from public.wine_edits where wine_id = (select w from ids) and field = 'label_photo_path'
           and member_id = (select a from ids)), 2, 'each change is logged, the refused one is not');

-- removed and put back: the same photo again, but a member decided on it
select pg_temp.begin_search();
select tests.act_as((select a from ids));
select lives_ok($$ select public.clear_label_photo((select w from ids)) $$, 'a member removes the photo');
select lives_ok($$ select public.restore_label_photo((select w from ids), 'two.webp', 'web') $$, 'and puts it back');
select tests.act_as_postgres();
select is(pg_temp.store('late.webp'), false, 'a photo that was put back stays');

-- corrected: the photo that was searched for shows another wine
select pg_temp.begin_search();
select tests.act_as((select a from ids));
select lives_ok($$ select public.update_wine((select w from ids), '{"ref_price": 12, "ref_price_currency": "EUR", "ref_price_source": "alko"}'::jsonb) $$,
  'a price is added');
select tests.act_as_postgres();
select is(pg_temp.store('three.webp'), true, 'which does not matter');
select pg_temp.begin_search();
select tests.act_as((select a from ids));
select lives_ok($$ select public.update_wine((select w from ids), '{"name": "Reserva"}'::jsonb) $$, 'the name is corrected');
select tests.act_as_postgres();
select is(pg_temp.store('late.webp'), false, 'which does');

select throws_ok($$ select public.replace_label_photo(gen_random_uuid(), 'x.webp', (select a from ids), 'web', null) $$,
  'P0001', 'wine_not_found', 'an unknown wine is refused');

update ids set v = public.label_photo_version(d);
select tests.act_as((select a from ids));
select lives_ok($$ select public.merge_wines((select d from ids), (select w from ids)) $$, 'the double is merged away');
select tests.act_as_postgres();
select is(public.replace_label_photo((select d from ids), 'x.webp', (select a from ids), 'web', (select v from ids)), false,
  'a wine that was merged away gets nothing');

select * from finish();
rollback;
