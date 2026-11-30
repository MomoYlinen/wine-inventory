begin;
\ir _helpers.psql
select plan(11);

create temp table ids (a uuid, wa uuid, wb uuid, wc uuid, wd uuid, stranger uuid);
grant select, update on ids to anon, authenticated;
insert into ids (a, stranger) values (tests.create_member('Alice'), tests.create_non_member());
select tests.act_as((select a from ids));

-- A: 2 bottles. B: bought 1, drunk 1. C: added then undone. D: 1 bottle, merged into A.
update ids set wa = (public.add_bottles(2, null, '{"producer":"Aaa Alpha","name":"Cuvee","color":"red","vintage":2019}')->>'wine_id')::uuid;
update ids set wb = (public.add_bottles(1, null, '{"producer":"Bbb Beta","color":"white","vintage":2020}')->>'wine_id')::uuid;
select public.drink_bottle((select wb from ids));
update ids set wc = (public.add_bottles(1, null, '{"producer":"Ccc Gamma","color":"red","vintage":2021}')->>'wine_id')::uuid;
update ids set wd = (public.add_bottles(1, null, '{"producer":"Ddd Delta","color":"red","vintage":2019}')->>'wine_id')::uuid;
select public.merge_wines((select wd from ids), (select wa from ids));

-- Undo C's only event directly (undo_last order is ambiguous within one transaction).
select tests.act_as_postgres();
update public.events set undone_at = now() where wine_id = (select wc from ids);
select tests.act_as((select a from ids));

select is((select array_agg(wine_id) from public.list_wines()), array[(select wa from ids)],
  'default list is exactly A (no finished, withdrawn or merged wines)');
select is((select array_agg(producer order by producer) from public.list_wines(true)), array['Aaa Alpha', 'Bbb Beta'],
  'including finished: A and B, in producer order');
select is((select in_stock from public.list_wines() where wine_id = (select wa from ids)), 3,
  'A in_stock is its 2 bottles plus the 1 merged in from D');
select is((select in_stock from public.list_wines(true) where wine_id = (select wb from ids)), 0, 'B is finished');
select isnt((select last_purchase_at from public.list_wines() where wine_id = (select wa from ids)), null,
  'A has a last purchase date');
select is((select count(*)::int from public.list_wines(true) where wine_id in ((select wc from ids), (select wd from ids))), 0,
  'withdrawn C and merged D never listed');
select is((select name || '/' || color || '/' || vintage::text from public.list_wines() limit 1), 'Cuvee/red/2019',
  'returns the specs columns');
select is((select specs_verified from public.list_wines() limit 1), false, 'returns specs_verified');

select tests.act_as_anon();
select throws_ok($$ select * from public.list_wines() $$, '42501', null, 'anon cannot call list_wines');
select tests.act_as_user((select stranger from ids));
select throws_ok($$ select * from public.list_wines() $$, 'P0001', 'not_a_member', 'non-member is refused');
select tests.act_as((select a from ids));
select is((select count(*)::int from public.list_wines(null)), 1, 'null flag behaves as false');

select * from finish();
rollback;
