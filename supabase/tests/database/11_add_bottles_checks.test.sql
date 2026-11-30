begin;
\ir _helpers.psql
select plan(8);

create temp table ids (a uuid);
grant select on ids to anon, authenticated;
insert into ids (a) values (tests.create_member('Alice'));
select tests.act_as((select a from ids));

select throws_ok($$ select public.add_bottles(1, null, '{"producer":"Check Half","color":"red","vintage":2019.5}', true) $$,
  'P0001', 'invalid_value', 'a fractional vintage raises invalid_value');
select is((select count(*)::int from public.wines where producer = 'Check Half'), 0, 'no wine created for a fractional vintage');

select throws_ok($$ select public.add_bottles(1, null, '{"producer":"Check Strong","color":"red","abv":135}', true) $$,
  'P0001', 'invalid_value', 'an abv of 135 raises invalid_value');
select is((select count(*)::int from public.wines where producer = 'Check Strong'), 0, 'no wine created for abv 135');

select throws_ok($$ select public.add_bottles(1, null, '{"producer":"Check Early","color":"red","drink_from":1500}', true) $$,
  'P0001', 'invalid_value', 'a drink_from of 1500 raises invalid_value');
select is((select count(*)::int from public.wines where producer = 'Check Early'), 0, 'no wine created for drink_from 1500');

select is(public.add_bottles(2, null, '{
  "producer":"Check Full","name":"Cuvée","vintage":2020,"color":"white","country":"Ranska","region":"Loire",
  "appellation":"Vouvray","grapes":[{"grape":"Chenin Blanc","percent":100}],"abv":13.5,"style":"kuiva",
  "drink_from":2024,"drink_until":2035,"pairings":["Kala","Kana"],"description":"Raikas.",
  "ref_price":32.9,"ref_price_currency":"EUR","ref_price_source":"alko",
  "ref_price_url":"https://www.alko.fi/tuotteet/1/","ref_price_checked_at":"2026-11-30"}', true)->>'status',
  'created', 'a valid full draft is created');

select throws_ok($$ select public.add_bottles(1, null, '{"producer":"  ","color":"red"}') $$,
  'P0001', 'missing_field', 'a blank producer is still missing_field');

select * from finish();
rollback;
