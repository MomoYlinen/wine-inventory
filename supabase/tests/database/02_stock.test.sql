begin;
\ir _helpers.psql
select plan(18);

create temp table ids (a uuid, b uuid, w uuid, m uuid, t uuid);
grant select on ids to anon, authenticated;
insert into ids (a, b) values (tests.create_member('Alice'), tests.create_member('Bob'));
insert into public.wines (producer, name, vintage, color) values ('Domaine Test', 'Rouge', 2020, 'red');
update ids set w = (select id from public.wines where producer = 'Domaine Test');
insert into public.wines (producer, name, vintage, color) values ('Target', '', 2019, 'red');
update ids set t = (select id from public.wines where producer = 'Target');
insert into public.wines (producer, name, vintage, color, merged_into)
  values ('Merged Dup', '', 2019, 'red', (select t from ids));
update ids set m = (select id from public.wines where producer = 'Merged Dup');

select tests.act_as((select a from ids));

select is((public.add_bottles(3, (select w from ids))->>'in_stock')::int, 3, 'A buys 3 → 3 in stock');
select is((public.drink_bottle((select w from ids), 5, 'great with lamb')->>'in_stock')::int, 2,
  'A drinks one → 2 in stock');
select is((select count(*)::int from public.reviews where rating = 5), 1, 'drink with rating stores a review');
select throws_ok($$ select public.drink_bottle((select w from ids), 6) $$, 'P0001', 'invalid_rating',
  'rating 6 rejected');
select throws_ok($$ select public.add_bottles(0, (select w from ids)) $$, 'P0001', 'invalid_quantity',
  'quantity 0 rejected');
select throws_ok($$ select public.add_bottles(-2, (select w from ids)) $$, 'P0001', 'invalid_quantity',
  'quantity -2 rejected');

select is((public.drink_bottle((select w from ids))->>'in_stock')::int, 1, 'drink → 1');
select is((public.drink_bottle((select w from ids))->>'in_stock')::int, 0, 'drink → 0');
select throws_ok($$ select public.drink_bottle((select w from ids)) $$, 'P0001', 'out_of_stock',
  'drinking with none left is refused');
select is((select in_stock from public.wine_stock where wine_id = (select w from ids)), 0, 'stock stays 0');

-- Review Focus 3: undo after the other person acted.
select is((public.add_bottles(1, (select w from ids))->>'in_stock')::int, 1, 'A buys 1 → 1');
select tests.act_as((select b from ids));
select is((public.drink_bottle((select w from ids))->>'in_stock')::int, 0, 'B drinks it → 0');
select tests.act_as((select a from ids));
select throws_ok($$ select public.undo_last() $$, 'P0001', 'undo_would_go_negative',
  'A cannot undo a purchase whose bottle B already drank');
select tests.act_as((select b from ids));
select is((public.undo_last()->>'in_stock')::int, 1, 'B undoes own drink → 1');
select tests.act_as_postgres();
select is((select undone_at from public.events
           where member_id = (select a from ids) order by created_at desc, id limit 1), null,
  'A''s latest event is untouched');
select tests.act_as((select b from ids));
select throws_ok($$ select public.undo_last() $$, 'P0001', 'nothing_to_undo', 'B has nothing left to undo');

select throws_ok($$ select public.adjust_stock((select w from ids), -1, '') $$, 'P0001', 'note_required',
  'adjust without a reason is refused');
select throws_ok($$ select public.add_bottles(1, (select m from ids)) $$, 'P0001', 'wine_merged',
  'cannot change stock of a merged wine');

select * from finish();
rollback;
