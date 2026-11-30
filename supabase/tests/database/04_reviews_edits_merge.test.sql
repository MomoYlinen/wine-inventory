begin;
\ir _helpers.psql
select plan(15);

create temp table ids (a uuid, b uuid, w uuid, d uuid);
grant select, update on ids to anon, authenticated;
insert into ids (a, b) values (tests.create_member('Alice'), tests.create_member('Bob'));

select tests.act_as((select a from ids));
update ids set w = (public.add_bottles(p_quantity => 2,
  p_wine => '{"producer":"Domaine Test","name":"Rouge","color":"red","vintage":2020}')->>'wine_id')::uuid;
update ids set d = (public.add_bottles(p_quantity => 2,
  p_wine => '{"producer":"Dup Wine","color":"red","vintage":2020}')->>'wine_id')::uuid;
select public.drink_bottle((select w from ids), 4);

-- Both people review the same bottle.
select tests.act_as((select b from ids));
select is(public.review_wine((select w from ids), 2, 'too tannic')->>'event_id',
  (select event_id::text from public.reviews where member_id = (select a from ids)),
  'B''s review attaches to the same bottle as A''s');
select is(jsonb_array_length(public.get_wine((select w from ids))->'reviews'), 2, 'two reviews shown');
select public.review_wine((select w from ids), 3);
select is(jsonb_array_length(public.get_wine((select w from ids))->'reviews'), 2, 'reviewing again updates, not adds');
select is((select rating::int from public.reviews where member_id = (select b from ids)), 3, 'B''s rating is now 3');
select throws_ok($$ select public.review_wine((select w from ids)) $$, 'P0001', 'invalid_rating',
  'empty review rejected');

-- Edits are logged.
select ok(public.update_wine((select w from ids), '{"abv":13.5,"specs_verified":true}')->'changed'
          @> '["abv","specs_verified"]'::jsonb, 'both changed fields reported');
select is((select count(*)::int from public.wine_edits where wine_id = (select w from ids)), 2, 'two edit rows');
select is((select new_value from public.wine_edits where wine_id = (select w from ids) and field = 'abv'),
  '13.5'::jsonb, 'edit row has the new value');
select is(public.update_wine((select w from ids), '{"abv":13.5,"specs_verified":true}')->'changed',
  '[]'::jsonb, 'unchanged values report nothing');
select is((select count(*)::int from public.wine_edits where wine_id = (select w from ids)), 2, 'no new edit rows');
select throws_ok($$ select public.update_wine((select w from ids), '{"location":"rack 2"}') $$,
  'P0001', 'unknown_field', 'unknown field rejected');

-- Merge a duplicate.
select is((public.merge_wines((select d from ids), (select w from ids))->>'in_stock')::int, 3,
  'merged stock is 1 + 2');
select is((select count(*)::int from public.find_wines('Dup Wine') where wine_id = (select d from ids)), 0,
  'merged wine no longer found');
select is(public.get_wine((select d from ids))->>'merged_into', (select w::text from ids),
  'merged wine points at the real one');
select throws_ok($$ select public.merge_wines((select d from ids), (select w from ids)) $$,
  'P0001', 'invalid_merge', 'cannot merge twice');

select * from finish();
rollback;
