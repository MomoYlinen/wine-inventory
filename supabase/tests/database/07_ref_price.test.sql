begin;
\ir _helpers.psql
select plan(11);

create temp table ids (a uuid, w uuid, w2 uuid);
grant select, update on ids to anon, authenticated;
insert into ids (a) values (tests.create_member('Alice'));
select tests.act_as((select a from ids));

update ids set w = (public.add_bottles(p_quantity => 1,
  p_wine => '{"producer":"Price Wine","name":"Rouge","color":"red","vintage":2020,"ref_price":32.9,"ref_price_currency":"EUR","ref_price_source":"alko","ref_price_url":"https://www.alko.fi/tuotteet/1/","ref_price_checked_at":"2026-11-30"}')->>'wine_id')::uuid;
select is((select (public.get_wine((select w from ids))#>>'{wine,ref_price}')::numeric), 32.90, 'add_bottles stores the reference price');
select is(public.get_wine((select w from ids))#>>'{wine,ref_price_checked_at}', '2026-11-30', 'check date stored');

select is((public.update_wine((select w from ids), '{"ref_price":24.9,"ref_price_source":"tallink_silja"}')->'changed') @> '["ref_price","ref_price_source"]'::jsonb, true,
  'update_wine reports both changed');
select is((select count(*)::int from public.wine_edits where wine_id = (select w from ids) and field in ('ref_price', 'ref_price_source')), 2,
  'two edits logged');

select throws_ok($$ select public.update_wine((select w from ids), '{"ref_price_source":"vivino"}') $$,
  'P0001', 'invalid_value', 'unknown source rejected');
select throws_ok($$ select public.update_wine((select w from ids), '{"ref_price":-1}') $$,
  'P0001', 'invalid_value', 'negative price rejected');
select throws_ok($$ select public.update_wine((select w from ids), '{"ref_price_checked_at":"yesterday"}') $$,
  'P0001', 'invalid_value', 'non-date rejected');

select public.update_wine((select w from ids), '{"ref_price":null,"ref_price_source":null}');
select is((select ref_price is null and ref_price_source is null from public.wines where id = (select w from ids)), true,
  'null clears both');

select throws_ok($$ select public.add_bottles(1, null, '{"producer":"Bad Source","color":"red","ref_price_source":"vivino"}') $$,
  'P0001', 'invalid_value', 'add_bottles rejects an unknown source');
select is((select count(*)::int from public.wines where producer = 'Bad Source'), 0, 'no wine created');

update ids set w2 = (public.add_bottles(p_quantity => 1,
  p_wine => '{"producer":"Verified Wine","color":"white","vintage":2022}')->>'wine_id')::uuid;
select public.update_wine((select w2 from ids), '{"specs_verified":true}');
select public.update_wine((select w2 from ids), '{"ref_price":19.9}');
select is((select specs_verified from public.wines where id = (select w2 from ids)), true, 'saving a price keeps specs_verified');

select * from finish();
rollback;
