begin;
\ir _helpers.psql
select plan(14);

create temp table ids (a uuid, w uuid, w2 uuid, w3 uuid, w4 uuid);
grant select, update on ids to anon, authenticated;
insert into ids (a) values (tests.create_member('Alice'));
select tests.act_as((select a from ids));

-- Fully undone wine disappears from search and lists.
update ids set w = (public.add_bottles(p_quantity => 1,
  p_wine => '{"producer":"Ghost Wine","color":"red","vintage":2020,"ref_price":12.5}')->>'wine_id')::uuid;
select public.undo_last();
select is((select count(*)::int from public.find_wines('Ghost Wine')), 0, 'withdrawn wine not found');
select is((select count(*)::int from public.list_inventory() where producer = 'Ghost Wine'), 0, 'withdrawn wine not listed');

-- A different vintage is not offered the withdrawn one as a duplicate.
select is(public.add_bottles(1, null, '{"producer":"Ghost Wine","color":"red","vintage":2021}')->>'status', 'created',
  'withdrawn wine not offered as a possible duplicate');
select public.undo_last();

-- Re-adding the same wine reuses the row, overwriting specs.
update ids set w2 = (public.add_bottles(2, null, '{"producer":"Ghost Wine","color":"white","vintage":2020,"region":"Loire"}')->>'wine_id')::uuid;
select is((select w2 from ids), (select w from ids), 're-add reuses the withdrawn wine id');
select is((select count(*)::int from public.wines where producer = 'Ghost Wine' and vintage = 2020), 1, 'still one row');
select is((select color || '/' || region || '/' || coalesce(ref_price::text, 'null') || '/' || specs_verified::text
           from public.wines where id = (select w from ids)), 'white/Loire/null/false',
  'specs overwritten, absent keys cleared, specs_verified false');
select is((select in_stock from public.find_wines('Ghost Wine') where vintage = 2020), 2, 'found again with stock');
select is((select count(*)::int from public.find_wines('Ghost Wine') where vintage = 2021), 0, 'other vintage still withdrawn');

-- A live wine with the same identity is still an exact duplicate.
select throws_ok($$ select public.add_bottles(1, null, '{"producer":"Ghost Wine","color":"red","vintage":2020}', true) $$,
  'P0001', 'exact_duplicate', 'live same-identity wine raises exact_duplicate');

-- One undone and one live event: not withdrawn.
update ids set w3 = (public.add_bottles(1, null, '{"producer":"Zinfandel Half","color":"red","vintage":2019}')->>'wine_id')::uuid;
select public.add_bottles(1, (select w3 from ids));
select public.undo_last();
select is((select count(*)::int from public.find_wines('Zinfandel Half')), 1, 'partly undone wine is not withdrawn');

-- Drunk to zero (nothing undone): not withdrawn.
update ids set w4 = (public.add_bottles(1, null, '{"producer":"Tempranillo Drunk","color":"red","vintage":2018}')->>'wine_id')::uuid;
select public.drink_bottle((select w4 from ids));
select is((select count(*)::int from public.find_wines('Tempranillo Drunk')), 1, 'drunk-to-zero wine is not withdrawn');

-- add_bottles by id on a withdrawn wine still works.
-- Undo both events directly: undo_last order is ambiguous for events created in one transaction.
select tests.act_as_postgres();
update public.events set undone_at = now() where wine_id = (select w4 from ids);
select tests.act_as((select a from ids));
select is(public.add_bottles(3, (select w4 from ids))->>'status', 'added', 'add by id on a withdrawn wine works');
select tests.act_as_postgres();
select is(private.is_withdrawn((select w4 from ids)), false, 'no longer withdrawn after the add');

-- A wine with no events at all is not withdrawn.
insert into public.wines (producer, color, vintage) values ('Eventless Wine', 'red', 2017);
select is(private.is_withdrawn((select id from public.wines where producer = 'Eventless Wine')), false,
  'a wine with zero events is not withdrawn');

select * from finish();
rollback;
