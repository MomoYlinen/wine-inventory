begin;
\ir _helpers.psql
select plan(33);

create temp table ids (a uuid, w uuid, x uuid, s uuid, stranger uuid);
grant select, update on ids to anon, authenticated;
insert into ids (a, stranger) values (tests.create_member('Alice'), tests.create_non_member());
select tests.act_as((select a from ids));

-- Both shops are kept
update ids set w = (public.add_bottles(p_quantity => 1,
  p_wine => '{"producer":"Two Shops","name":"Ripasso","color":"red","vintage":2023,"ref_price":24.99,"ref_price_currency":"EUR","ref_price_source":"alko","ref_price_url":"https://www.alko.fi/1","ref_price_checked_at":"2026-12-27","ref_price_vintage":2023}')->>'wine_id')::uuid;
select is(public.get_wine((select w from ids))->'prices',
  '[{"source":"alko","price":24.99,"currency":"EUR","url":"https://www.alko.fi/1","checked_at":"2026-12-27","vintage":2023}]'::jsonb,
  'add_bottles stores the shop price with its vintage');

select is(public.update_wine((select w from ids), '{"ref_price":15.95,"ref_price_source":"tallink_silja"}')->'changed'
  @> '["ref_price","ref_price_source","ref_price_vintage","ref_price_url","ref_price_checked_at"]'::jsonb, true,
  'a new price reports the fields it emptied');
select is(jsonb_array_length(public.get_wine((select w from ids))->'prices'), 2, 'both shops kept');
select is(public.get_wine((select w from ids))#>>'{prices,0,source}', 'alko', 'Alko comes first');
select is((public.get_wine((select w from ids))#>>'{prices,0,price}')::numeric, 24.99, 'the Alko price is untouched');
select is(public.get_wine((select w from ids))->'prices'->1,
  '{"source":"tallink_silja","price":15.95,"currency":null,"url":null,"checked_at":null,"vintage":null}'::jsonb,
  'the other shop inherits no vintage, link or date');
select is((public.get_wine((select w from ids))#>>'{wine,ref_price}')::numeric, 15.95, 'the single price is the one saved last');
select is((select count(*)::int from public.wine_edits where wine_id = (select w from ids)
           and field in ('ref_price_vintage', 'ref_price_url', 'ref_price_checked_at')), 3, 'emptied fields are logged');

-- An amount without a shop belongs to the shop it was saved for
select public.update_wine((select w from ids), '{"ref_price":14.95}');
select is((public.get_wine((select w from ids))#>>'{prices,1,price}')::numeric, 14.95, 'the shop stays and its price follows');
select is(public.get_wine((select w from ids))#>>'{wine,ref_price_source}', 'tallink_silja', 'the shop is not emptied');

-- Other edits leave prices alone
select public.update_wine((select w from ids), '{"style":"kuiva"}');
select is(jsonb_array_length(public.get_wine((select w from ids))->'prices'), 2, 'an unrelated edit keeps both');

-- Naming a shop without an amount changes that shop's own price, never copies the other's over it
select public.update_wine((select w from ids), '{"ref_price_source":"alko","ref_price_vintage":2022}');
select is(public.get_wine((select w from ids))->'prices'->0,
  '{"source":"alko","price":24.99,"currency":"EUR","url":"https://www.alko.fi/1","checked_at":"2026-12-27","vintage":2022}'::jsonb,
  'the Alko price keeps its amount, link and date');
select is((public.get_wine((select w from ids))#>>'{prices,1,price}')::numeric, 14.95, 'the other shop is untouched');
select is((select new_value from public.wine_edits where wine_id = (select w from ids) and field = 'ref_price'
           order by created_at desc, id desc limit 1) is not null, true, 'the change of the single price is logged');
select public.update_wine((select w from ids), '{"ref_price":14.95,"ref_price_source":"tallink_silja"}');

-- The vintage has to be a whole year
select throws_ok($$ select public.update_wine((select w from ids), '{"ref_price_vintage":2022.5}') $$, 'P0001', 'invalid_value', 'half a year rejected');
select throws_ok($$ select public.update_wine((select w from ids), '{"ref_price_vintage":"x"}') $$, 'P0001', 'invalid_value', 'text rejected');
select throws_ok($$ select public.update_wine((select w from ids), '{"ref_price_vintage":22}') $$, 'P0001', 'invalid_value', 'a two-digit year rejected');

-- Clearing one shop
select public.update_wine((select w from ids), '{"ref_price":null,"ref_price_source":"alko"}');
select is((select jsonb_agg(p->>'source') from jsonb_array_elements(public.get_wine((select w from ids))->'prices') p),
  '["tallink_silja"]'::jsonb, 'only the named shop is cleared');
select public.update_wine((select w from ids), '{"ref_price":null,"ref_price_source":"tallink_silja"}');
select is(public.get_wine((select w from ids))->'prices', '[]'::jsonb, 'then the other one, with no price saved in between');
select public.update_wine((select w from ids), '{"ref_price":14.95,"ref_price_source":"tallink_silja"}');
select public.update_wine((select w from ids), '{"ref_price":null,"ref_price_source":null}');
select is(public.get_wine((select w from ids))->'prices', '[]'::jsonb, 'clearing without a shop clears the last saved one');

-- A price without a shop has no row
update ids set x = (public.add_bottles(p_quantity => 1,
  p_wine => '{"producer":"Zweigelt Kellerei","color":"white","ref_price":19.9}')->>'wine_id')::uuid;
select is(public.get_wine((select x from ids))->'prices', '[]'::jsonb, 'no shop, no row');
select is((public.get_wine((select x from ids))#>>'{wine,ref_price}')::numeric, 19.90, 'the price itself is kept');

select public.update_wine((select x from ids), '{"ref_price_source":"alko"}');
select is((public.get_wine((select x from ids))#>>'{prices,0,price}')::numeric, 19.90, 'naming the shop later gives it its row');
select throws_ok($$ select public.update_wine((select x from ids), '{"ref_price_source":"tallink_silja"}') $$,
  'P0001', 'missing_field', 'a shop without a price needs an amount');
select is(jsonb_array_length(public.get_wine((select x from ids))->'prices'), 1, 'and nothing was copied');

-- Scan and wishlist
update ids set s = (public.save_scan('wish', null,
  '{"producer":"Wished","name":"Riserva","color":"red","vintage":2021,"ref_price":27.9,"ref_price_currency":"EUR","ref_price_source":"alko","ref_price_vintage":2022}')->>'wine_id')::uuid;
select is((public.get_wine((select s from ids))#>>'{prices,0,vintage}')::int, 2022, 'save_scan stores the price''s vintage');
select public.update_wine((select s from ids), '{"ref_price":21.5,"ref_price_source":"tallink_silja"}');
select is((select jsonb_array_length(prices) from public.list_wishes() where wine_id = (select s from ids)), 2, 'list_wishes returns both');
select is((select prices->0->>'vintage' from public.list_wishes() where wine_id = (select s from ids)), '2022', 'with the vintage');
select is((select prices from public.list_wishes() l where l.wine_id = (select s from ids)),
  public.get_wine((select s from ids))->'prices', 'the same shape in both');

-- Access
select is((select count(*)::int from public.wine_prices where wine_id = (select s from ids)), 2, 'a member reads the prices of their wines');
select throws_ok($$ insert into public.wine_prices (wine_id, source, price) values ((select x from ids), 'alko', 1) $$,
  '42501', null, 'a member cannot write prices directly');
select tests.act_as_user((select stranger from ids));
select is((select count(*)::int from public.wine_prices), 0, 'a stranger reads none');
select tests.act_as_anon();
select throws_ok($$ select count(*) from public.wine_prices $$, '42501', null, 'anon has no access');

select * from finish();
rollback;
