begin;
\ir _helpers.psql
select plan(17);

create temp table ids (a uuid, margaux uuid, lamb uuid);
grant select, update on ids to anon, authenticated;
insert into ids (a) values (tests.create_member('Alice'));

select tests.act_as((select a from ids));

-- Review Focus 1: same wine, label read differently.
select is(public.add_bottles(p_quantity => 1,
            p_wine => '{"producer":"Château Margaux","color":"red","vintage":2015}')->>'status',
  'created', 'new wine is created');
update ids set margaux = (select id from public.wines where producer = 'Château Margaux');
select is(public.add_bottles(p_quantity => 1,
            p_wine => '{"producer":"Chateau Margaux","color":"red","vintage":2015}')->>'status',
  'possible_duplicates', 'missing accent is caught as a possible duplicate');
select is(public.add_bottles(p_quantity => 1,
            p_wine => '{"producer":"Chateau Margaux","color":"red","vintage":2015}')#>>'{candidates,0,wine_id}',
  (select margaux::text from ids), 'the existing wine is the first candidate');
select is(public.add_bottles(p_quantity => 1,
            p_wine => '{"producer":"CHATEAU MARGAUX","color":"red","vintage":2015}')->>'status',
  'possible_duplicates', 'upper case is caught as a possible duplicate');
select is(public.add_bottles(p_quantity => 2,
            p_wine => '{"producer":"Château Margaux","color":"red","vintage":2016}')->>'status',
  'created', 'a different vintage is a different wine');

-- Review Focus 4: non-vintage wines.
select is(public.add_bottles(p_quantity => 1,
            p_wine => '{"producer":"Bollinger","name":"Special Cuvée","color":"sparkling"}')->>'status',
  'created', 'NV wine created');
select is(public.add_bottles(p_quantity => 1,
            p_wine => '{"producer":"Bollinger","name":"Special Cuvée","color":"sparkling"}')->>'status',
  'possible_duplicates', 'same NV wine is a possible duplicate');
select throws_ok($$ select public.add_bottles(p_quantity => 1, p_confirm_new => true,
            p_wine => '{"producer":"Bollinger","name":"Special Cuvée","color":"sparkling"}') $$,
  'P0001', 'exact_duplicate', 'confirm_new cannot create an exact duplicate');
select is(public.add_bottles(p_quantity => 1,
            p_wine => '{"producer":"Bollinger","name":"Special Cuvée","color":"sparkling","vintage":2019}')->>'status',
  'possible_duplicates', 'NV vs vintage is a candidate');
select is(public.add_bottles(p_quantity => 1, p_confirm_new => true,
            p_wine => '{"producer":"Bollinger","name":"Special Cuvée","color":"sparkling","vintage":2019}')->>'status',
  'created', 'confirmed different wine is created');

select throws_ok($$ select public.add_bottles(p_quantity => 1,
            p_wine => '{"producer":"X","color":"red","colour":"red"}') $$,
  'P0001', 'unknown_field', 'unknown key rejected');

select is((select count(*)::int from public.find_wines('margaux')), 2, 'search finds both Margaux vintages');
select is((select in_stock from public.find_wines('margaux') where vintage = 2015), 1, 'search returns stock');

-- list_inventory filters.
select tests.act_as_postgres();
insert into public.wines (producer, color) values ('Empty Red', 'red');
insert into public.wines (producer, color, merged_into)
  values ('Merged Red', 'red', (select margaux from ids));
insert into public.events (wine_id, member_id, type, qty_delta)
  select id, (select a from ids), 'purchase', 1 from public.wines where producer = 'Merged Red';
insert into public.wines (producer, color, drink_from) values ('Future Red', 'red', extract(year from now())::int + 1);
insert into public.events (wine_id, member_id, type, qty_delta)
  select id, (select a from ids), 'purchase', 1 from public.wines where producer = 'Future Red';
select tests.act_as((select a from ids));

select is((select count(*)::int from public.list_inventory(p_color => 'red')
           where producer in ('Empty Red', 'Merged Red')), 0,
  'inventory excludes empty and merged wines');
select is((select count(*)::int from public.list_inventory(p_ready_now => true) where producer = 'Future Red'), 0,
  'ready-now excludes a wine not ready until next year');

-- get_wine.
update ids set lamb = (public.add_bottles(p_quantity => 2,
  p_wine => '{"producer":"Lamb Friend","color":"red","vintage":2018}')->>'wine_id')::uuid;
select public.drink_bottle((select lamb from ids), 4, 'nice');
select is(public.get_wine((select lamb from ids))#>>'{events,0,type}', 'consume', 'events are newest first');
select is((public.get_wine((select lamb from ids))#>>'{reviews,0,rating}')::int, 4, 'review from the drink is shown');

select * from finish();
rollback;
