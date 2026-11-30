begin;
\ir _helpers.psql
select plan(7);

create temp table ids (a uuid, w uuid);
grant select, update on ids to anon, authenticated;
insert into ids (a) values (tests.create_member('Alice'));
select tests.act_as((select a from ids));
update ids set w = (public.add_bottles(p_quantity => 2,
  p_wine => '{"producer":"Undo Wine","name":"Rouge","color":"red","vintage":2021}')->>'wine_id')::uuid;

-- update_wine checks values, not only key names.
select throws_ok($$ select public.update_wine((select w from ids), '{"grapes":"Merlot 80%"}') $$,
  'P0001', 'invalid_value', 'grapes must be a list');
select throws_ok($$ select public.update_wine((select w from ids), '{"color":null}') $$,
  'P0001', 'invalid_color', 'color cannot be cleared');
select throws_ok($$ select public.update_wine((select w from ids), '{"abv":40}') $$,
  'P0001', 'invalid_value', 'abv over 25 rejected with a readable code');
select throws_ok($$ select public.update_wine((select w from ids), '{"drink_from":1500}') $$,
  'P0001', 'invalid_value', 'drinking window year out of range rejected');
select is((select jsonb_typeof(grapes) from public.wines where id = (select w from ids)), 'array',
  'grapes stayed a list');

-- undo says what it undid.
select is(public.undo_last()#>>'{undone,producer}', 'Undo Wine', 'undo names the wine');
select ok((select public.add_bottles(1, (select w from ids)) is not null) and (public.undo_last()->'undone' ? 'occurred_at'), 'undo includes when the event happened');

select * from finish();
rollback;
