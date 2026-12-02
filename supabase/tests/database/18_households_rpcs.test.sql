begin;
\ir _helpers.psql
select plan(57);

-- Household A: Alice and Aaro. Household B: Bea and Bertta.
create temp table ids (alice uuid, aaro uuid, bea uuid, bertta uuid, ha uuid, hb uuid,
                       w uuid, w2 uuid, w3 uuid, wa uuid, wr uuid, ev_a uuid, wish_a uuid, wish_a_removed uuid,
                       wish_b uuid, t_a uuid, t_a_undone uuid);
grant select, update on ids to anon, authenticated, service_role;
create temp table r (k text, j jsonb);
grant select, insert on r to anon, authenticated, service_role;

insert into ids (ha, hb) values (tests.create_household('A'), tests.create_household('B'));
update ids set alice = tests.create_member('Alice', ha), aaro = tests.create_member('Aaro', ha),
               bea = tests.create_member('Bea', hb), bertta = tests.create_member('Bertta', hb);

-- Household A's data on Alpha (stock 2 after one drunk, an open wish, a tasting and an undone tasting),
-- and a removed wish on Removed. Written as postgres.
insert into public.wines (producer, name, vintage, color) values ('Alpha', 'Only A', 2018, 'red'),
                                                                 ('Removed', 'Wish', 2017, 'white');
update ids set wa = (select id from public.wines where producer = 'Alpha'),
               wr = (select id from public.wines where producer = 'Removed');
insert into public.events (wine_id, member_id, type, qty_delta) select wa, alice, 'purchase', 3 from ids;
insert into public.events (wine_id, member_id, type, qty_delta) select wa, alice, 'consume', -1 from ids;
update ids set ev_a = (select id from public.events where wine_id = ids.wa and type = 'consume');
insert into public.wishes (wine_id, member_id) select wa, alice from ids;
update ids set wish_a = (select id from public.wishes where wine_id = ids.wa);
insert into public.wishes (wine_id, member_id, closed_at, closed_by, closed_reason)
  select wr, alice, now(), alice, 'removed' from ids;
update ids set wish_a_removed = (select id from public.wishes where wine_id = ids.wr);
insert into public.tastings (wine_id, member_id, note) select wa, alice, 'live' from ids;
insert into public.tastings (wine_id, member_id, note, undone_at) select wa, alice, 'undone', now() from ids;
update ids set t_a = (select id from public.tastings where note = 'live'),
               t_a_undone = (select id from public.tastings where note = 'undone');

-- ---------------------------------------------------------------- catalog searches see the whole catalog
select tests.act_as((select alice from ids));
insert into r select 'a_new', public.add_bottles(3, null,
  '{"producer":"Shared Estate","name":"Cuvée","vintage":2019,"color":"red","region":"Rioja"}'::jsonb, true);
select is((select j->>'status' from r where k = 'a_new'), 'created', 'Alice creates a new wine');
update ids set w = (select (j->>'wine_id')::uuid from r where k = 'a_new');
select tests.act_as_postgres();
update public.wines set specs_verified = true where id = (select w from ids);

select tests.act_as((select bea from ids));
select is((select count(*)::int from public.find_wines('Shared Estate')), 1, 'Bea finds the wine Alice added');
select is((select wine_id from public.find_wines('Shared Estate')), (select w from ids), 'with the same wine id');
select is((select in_stock from public.find_wines('Shared Estate')), 0, 'and her household stock 0');
insert into r select 'b_match', public.scan_match('{"producer":"Shared Estate","name":"Cuvée","vintage":2019}'::jsonb);
select is((select (j->>'wine_id')::uuid from r where k = 'b_match'), (select w from ids), 'scan_match finds it for Bea');
select is((select (j->>'in_stock')::int from r where k = 'b_match'), 0, 'with Bea''s stock 0');

-- scan_match reports only Bea's household: no open wish, never drunk
insert into r select 'b_alpha', public.scan_match('{"producer":"Alpha","name":"Only A","vintage":2018}'::jsonb);
select is((select (j->>'wine_id')::uuid from r where k = 'b_alpha'), (select wa from ids), 'scan_match finds Alpha');
select is((select (j->>'open_wish')::boolean from r where k = 'b_alpha'), false, 'Alice''s open wish is not Bea''s');
select is((select j->'last_drunk_at' from r where k = 'b_alpha'), 'null'::jsonb, 'Alice''s drinking is not Bea''s');
select tests.act_as((select aaro from ids));
insert into r select 'a_alpha', public.scan_match('{"producer":"Alpha","name":"Only A","vintage":2018}'::jsonb);
select is((select (j->>'open_wish')::boolean from r where k = 'a_alpha'), true, 'Aaro sees his household''s wish');
select isnt((select j->'last_drunk_at' from r where k = 'a_alpha'), 'null'::jsonb, 'and its drinking');

-- ---------------------------------------------------------------- add_bottles on another household's wine
select tests.act_as((select bea from ids));
insert into r select 'b_add', public.add_bottles(2, (select w from ids));
select is((select j->>'status' from r where k = 'b_add'), 'added', 'Bea adds to the shared wine');
select is((select (j->>'in_stock')::int from r where k = 'b_add'), 2, 'Bea''s stock is 2');
select tests.act_as_postgres();
select is(private.household_stock((select w from ids), (select ha from ids)), 3, 'Alice''s stock is still 3');
select is((select count(*)::int from public.wines where producer = 'Shared Estate'), 1, 'no new wine');
select is((select region from public.wines where id = (select w from ids)), 'Rioja', 'facts unchanged');
select is((select specs_verified from public.wines where id = (select w from ids)), true, 'specs_verified unchanged');

-- exact_duplicate only when the caller's household stocks the wine
select tests.act_as((select alice from ids));
select throws_ok($$ select public.add_bottles(1, null,
  '{"producer":"Shared Estate","name":"Cuvée","vintage":2019,"color":"red"}'::jsonb, true) $$,
  'P0001', 'exact_duplicate', 'Alice adding a wine she stocks is exact_duplicate, as today');
select tests.act_as((select bea from ids));
select throws_ok($$ select public.add_bottles(1, null,
  '{"producer":"Shared Estate","name":"Cuvée","vintage":2019,"color":"red"}'::jsonb, true) $$,
  'P0001', 'exact_duplicate', 'and so is Bea once she stocks it');

-- a new-wine payload matching a wine only the other household stocks: reused, facts kept, added
select tests.act_as((select alice from ids));
insert into r select 'a_new2', public.add_bottles(4, null,
  '{"producer":"Second Estate","name":"Tinto","vintage":2020,"color":"red","region":"Douro"}'::jsonb, true);
update ids set w2 = (select (j->>'wine_id')::uuid from r where k = 'a_new2');
select tests.act_as_postgres();
update public.wines set specs_verified = true where id = (select w2 from ids);
select tests.act_as((select bea from ids));
insert into r select 'b_new2', public.add_bottles(2, null,
  '{"producer":"Second Estate","name":"Tinto","vintage":2020,"color":"red","region":"Elsewhere"}'::jsonb, true);
select is((select j->>'status' from r where k = 'b_new2'), 'added', 'Bea''s scan of the same wine is added');
select is((select (j->>'wine_id')::uuid from r where k = 'b_new2'), (select w2 from ids), 'to the same wine');
select is((select (j->>'in_stock')::int from r where k = 'b_new2'), 2, 'Bea''s stock is 2');
select tests.act_as_postgres();
select is((select region from public.wines where id = (select w2 from ids)), 'Douro', 'the shared facts are kept');
select is((select specs_verified from public.wines where id = (select w2 from ids)), true, 'still verified');
select is((select count(*)::int from public.wines where producer = 'Second Estate'), 1, 'no second wine');
select is(private.household_stock((select w2 from ids), (select ha from ids)), 4, 'Alice''s stock is still 4');

-- another household's wish alone also keeps the facts, and the purchase does not close that wish
select tests.act_as((select bea from ids));
insert into r select 'b_wish3', public.save_scan('wish', null,
  '{"producer":"Third Estate","color":"white","region":"Mosel"}'::jsonb);
update ids set w3 = (select (j->>'wine_id')::uuid from r where k = 'b_wish3');
select tests.act_as((select alice from ids));
insert into r select 'a_new3', public.add_bottles(1, null,
  '{"producer":"Third Estate","color":"white","region":"Baden"}'::jsonb, true);
select is((select j->>'status' from r where k = 'a_new3'), 'added', 'a wine another household wished for is added');
select is((select (j->>'wine_id')::uuid from r where k = 'a_new3'), (select w3 from ids), 'to that wine');
select is((select j->'closed_wish_id' from r where k = 'a_new3'), 'null'::jsonb, 'closing no wish of Alice''s');
select tests.act_as_postgres();
select is((select region from public.wines where id = (select w3 from ids)), 'Mosel', 'its facts are kept');
select is((select closed_at from public.wishes where wine_id = (select w3 from ids)), null, 'Bea''s wish stays open');

-- ---------------------------------------------------------------- stock checks use the caller's household
select tests.act_as((select bea from ids));
select throws_ok($$ select public.drink_bottle((select wa from ids)) $$, 'P0001', 'out_of_stock',
  'Bea cannot drink a wine only Alice stocks');
select throws_ok($$ select public.adjust_stock((select wa from ids), -1, 'broke') $$, 'P0001',
  'stock_would_go_negative', 'nor adjust it below her own 0');

-- undo_last undoes only Bea's own last action
insert into r select 'b_undo', public.undo_last();
select is((select (j#>>'{undone,wine_id}')::uuid from r where k = 'b_undo'), (select w2 from ids),
  'Bea''s undo takes back her own last purchase');
select is((select (j->>'in_stock')::int from r where k = 'b_undo'), 0, 'her stock of it is 0 again');
select tests.act_as_postgres();
select is(private.household_stock((select w2 from ids), (select ha from ids)), 4, 'Alice''s stock is unchanged');

-- ---------------------------------------------------------------- wishes are per household
select tests.act_as((select bea from ids));
insert into r select 'b_wish', public.save_scan('wish', (select wa from ids));
select is((select (j->>'created_wish')::boolean from r where k = 'b_wish'), true,
  'Bea gets her own wish although Alice has an open one');
select isnt((select (j->>'wish_id')::uuid from r where k = 'b_wish'), (select wish_a from ids), 'a different wish');
update ids set wish_b = (select (j->>'wish_id')::uuid from r where k = 'b_wish');

insert into r select 'b_buy', public.add_bottles(1, (select wa from ids));
select is((select (j->>'closed_wish_id')::uuid from r where k = 'b_buy'), (select wish_b from ids),
  'Bea''s purchase closes her own wish');
insert into r select 'b_undo2', public.undo_last();
select tests.act_as_postgres();
select is((select closed_at from public.wishes where id = (select wish_a from ids)), null, 'Alice''s wish never closed');
select is((select closed_at from public.wishes where id = (select wish_b from ids)), null,
  'undo reopens Bea''s wish although Alice has an open wish on the wine');

-- ---------------------------------------------------------------- another household's ids are like missing ids
select tests.act_as((select bea from ids));
select throws_ok($$ select public.remove_wish((select wish_a from ids)) $$, 'P0001', 'wish_not_found',
  'remove_wish on Alice''s wish');
select throws_ok($$ select public.set_wish_note((select wish_a from ids), 'mine') $$, 'P0001', 'wish_not_found',
  'set_wish_note on Alice''s wish');
select throws_ok($$ select public.reopen_wish((select wish_a_removed from ids)) $$, 'P0001', 'wish_not_found',
  'reopen_wish on Alice''s removed wish');
select throws_ok($$ select public.undo_tasting((select t_a from ids)) $$, 'P0001', 'tasting_not_found',
  'undo_tasting on Alice''s tasting');
select throws_ok($$ select public.restore_tasting((select t_a_undone from ids)) $$, 'P0001', 'tasting_not_found',
  'restore_tasting on Alice''s tasting');
select throws_ok($$ select public.review_wine((select wa from ids), 4, null, gen_random_uuid()) $$, 'P0001',
  'wine_not_found', 'review_wine with a random event id');
select throws_ok($$ select public.review_wine((select wa from ids), 4, null, (select ev_a from ids)) $$, 'P0001',
  'wine_not_found', 'review_wine with Alice''s event gives the same error');
insert into r select 'b_review', public.review_wine((select wa from ids), 4);
select is((select j->'event_id' from r where k = 'b_review'), 'null'::jsonb,
  'a review without an event does not attach to Alice''s drinking');
select tests.act_as_postgres();
select is((select (closed_at is null and note is null) from public.wishes where id = (select wish_a from ids)), true,
  'Alice''s open wish is untouched');
select is((select closed_reason from public.wishes where id = (select wish_a_removed from ids)), 'removed',
  'Alice''s removed wish stays removed');
select is((select (t.undone_at is null) from public.tastings t where id = (select t_a from ids)), true,
  'Alice''s tasting is untouched');

-- ---------------------------------------------------------------- pairing chat names only household members
select tests.act_as((select bea from ids));
select is((select (public.pairing_chat_open()::jsonb)->'others'), '["Bertta"]'::jsonb,
  'Bea''s chat names Bertta, not Alice or Aaro');
select tests.act_as((select alice from ids));
select is((select (public.pairing_chat_open()::jsonb)->'others'), '["Aaro"]'::jsonb, 'Alice''s chat names Aaro only');

-- ---------------------------------------------------------------- policy helpers take no household id
select tests.act_as((select bea from ids));
select throws_ok($$ select private.household_uses_wine((select wa from ids), (select ha from ids)) $$, '42501', null,
  'a member cannot ask about another household with household_uses_wine');
select throws_ok($$ select private.member_household((select alice from ids)) $$, '42501', null,
  'nor look up another member''s household');
select is((select count(*)::int from public.wines where id in (select w from ids union all select wr from ids)), 1,
  'Bea still reads the wine her household uses and not the one it does not');

select * from finish();
rollback;
