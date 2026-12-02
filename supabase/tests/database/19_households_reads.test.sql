begin;
\ir _helpers.psql
select plan(77);

-- Household A: Alice and Aaro. Household B: Bea and Bertta.
-- w: both hold it (A 3, B 1). wb: only B. wa: only A (drunk once). wwish: B only wished for it.
-- wundone: A holds it, B's only purchase is undone.
create temp table ids (alice uuid, aaro uuid, bea uuid, bertta uuid, ha uuid, hb uuid, stranger uuid,
                       w uuid, wb uuid, wa uuid, wwish uuid, wundone uuid, ev_wb uuid);
grant select, update on ids to anon, authenticated, service_role;
create temp table r (k text, j jsonb);
grant select, insert on r to anon, authenticated, service_role;

insert into ids (ha, hb, stranger) values (tests.create_household('A'), tests.create_household('B'),
                                           tests.create_non_member());
update ids set alice = tests.create_member('Alice', ha), aaro = tests.create_member('Aaro', ha),
               bea = tests.create_member('Bea', hb), bertta = tests.create_member('Bertta', hb);

insert into public.wines (producer, name, vintage, color, region, style, pairings) values
  ('Shared', 'Both', 2019, 'red', 'Rioja', 'tanniininen', array['liha']),
  ('Bonly', 'B', 2020, 'white', 'Mosel', null, '{}'),
  ('Aonly', 'A', 2018, 'red', 'Rioja', 'kevyt', '{}'),
  ('Wished', 'B', 2021, 'red', 'Rioja', null, '{}'),
  ('Undone', 'B', 2016, 'red', 'Rioja', null, '{}');
update ids set w = (select id from public.wines where producer = 'Shared'),
               wb = (select id from public.wines where producer = 'Bonly'),
               wa = (select id from public.wines where producer = 'Aonly'),
               wwish = (select id from public.wines where producer = 'Wished'),
               wundone = (select id from public.wines where producer = 'Undone');

-- Household A
insert into public.events (wine_id, member_id, type, qty_delta, occurred_at)
  select w, alice, 'purchase', 3, now() from ids;
insert into public.reviews (wine_id, member_id, rating, note) select w, alice, 5, 'A says' from ids;
insert into public.wishes (wine_id, member_id) select w, alice from ids;
insert into public.tastings (wine_id, member_id, note) select w, aaro, 'A tasted' from ids;
insert into public.events (wine_id, member_id, type, qty_delta) select wa, alice, 'purchase', 2 from ids;
insert into public.events (wine_id, member_id, type, qty_delta) select wa, alice, 'consume', -1 from ids;
insert into public.reviews (wine_id, member_id, event_id, rating)
  select wa, alice, e.id, 4 from ids join public.events e on e.wine_id = ids.wa and e.type = 'consume';
insert into public.wishes (wine_id, member_id) select wa, aaro from ids;
insert into public.tastings (wine_id, member_id) select wa, alice from ids;
insert into public.events (wine_id, member_id, type, qty_delta) select wundone, alice, 'purchase', 2 from ids;

-- Household B
insert into public.events (wine_id, member_id, type, qty_delta, occurred_at)
  select w, bea, 'purchase', 1, '2026-01-01T00:00:00Z' from ids;
insert into public.reviews (wine_id, member_id, rating, note) select w, bea, 3, 'B says' from ids;
insert into public.tastings (wine_id, member_id, note) select w, bertta, 'B tasted' from ids;
insert into public.events (wine_id, member_id, type, qty_delta) select wb, bea, 'purchase', 2 from ids;
insert into public.events (wine_id, member_id, type, qty_delta) select wb, bea, 'consume', -1 from ids;
update ids set ev_wb = (select id from public.events where wine_id = ids.wb and type = 'consume');
insert into public.reviews (wine_id, member_id, event_id, rating) select wb, bea, ev_wb, 2 from ids;
insert into public.wishes (wine_id, member_id, note) select wwish, bea, 'B wants' from ids;
insert into public.events (wine_id, member_id, type, qty_delta, undone_at)
  select wundone, bertta, 'purchase', 1, now() from ids;

-- Shared edit history on w, one edit from each household
insert into public.wine_edits (wine_id, member_id, field, old_value, new_value, created_at)
  select w, alice, 'region', '"Rioja Alta"', '"Rioja"', now() - interval '1 hour' from ids;
insert into public.wine_edits (wine_id, member_id, field, old_value, new_value, created_at)
  select w, bea, 'style', 'null', '"tanniininen"', now() from ids;

-- ---------------------------------------------------------------- list_wines
select tests.act_as((select bea from ids));
select set_eq($$ select wine_id from public.list_wines(true) $$,
  $$ select unnest(array[w, wb]) from ids $$,
  'list_wines(true) for Bea: only B''s wines (not A''s, not wished, not B-undone)');
select set_eq($$ select wine_id from public.list_wines() $$,
  $$ select unnest(array[w, wb]) from ids $$, 'list_wines() for Bea: B''s wines in stock');
select is((select in_stock from public.list_wines() where wine_id = (select w from ids)), 1,
  'list_wines: Bea''s stock of the shared wine is 1');
select is((select last_purchase_at from public.list_wines() where wine_id = (select w from ids)),
  '2026-01-01T00:00:00Z'::timestamptz, 'list_wines: last purchase is B''s, not A''s');
select ok(not exists (select 1 from public.list_wines(true) where wine_id = (select wa from ids)),
  'list_wines(true) for Bea never returns a wine only A has');
select ok(not exists (select 1 from public.list_wines(true) where wine_id = (select wwish from ids)),
  'list_wines(true) for Bea leaves out a wine B only wished for');
select ok(not exists (select 1 from public.list_wines(true) where wine_id = (select wundone from ids)),
  'list_wines(true) for Bea leaves out a wine whose B events are all undone, though A holds it');

select tests.act_as((select alice from ids));
select set_eq($$ select wine_id from public.list_wines(true) $$,
  $$ select unnest(array[w, wa, wundone]) from ids $$, 'list_wines(true) for Alice: A''s wines');
select is((select in_stock from public.list_wines() where wine_id = (select w from ids)), 3,
  'list_wines: Alice''s stock of the shared wine is 3');

-- ---------------------------------------------------------------- list_inventory
select tests.act_as((select bea from ids));
select set_eq($$ select wine_id from public.list_inventory() $$,
  $$ select unnest(array[w, wb]) from ids $$, 'list_inventory for Bea: only B''s wines');
select is((select in_stock from public.list_inventory() where wine_id = (select w from ids)), 1,
  'list_inventory: Bea''s stock of the shared wine is 1');
select set_eq($$ select wine_id from public.list_inventory('red', 'Rioja') $$,
  $$ select w from ids $$, 'list_inventory filters still apply, within B''s wines');
select ok(not exists (select 1 from public.list_inventory() where wine_id = (select wa from ids)),
  'list_inventory for Bea never returns a wine only A has');

select tests.act_as((select alice from ids));
select set_eq($$ select wine_id from public.list_inventory() $$,
  $$ select unnest(array[w, wa, wundone]) from ids $$, 'list_inventory for Alice: A''s wines');
select is((select in_stock from public.list_inventory() where wine_id = (select w from ids)), 3,
  'list_inventory: Alice''s stock of the shared wine is 3');

-- ---------------------------------------------------------------- list_wishes
select tests.act_as((select bea from ids));
select set_eq($$ select wine_id from public.list_wishes() $$, $$ select wwish from ids $$,
  'list_wishes for Bea: only B''s wish');
select is((select added_by from public.list_wishes() where wine_id = (select wwish from ids)), 'Bea', 'by Bea');
select is((select note from public.list_wishes() where wine_id = (select wwish from ids)), 'B wants', 'with its note');

select tests.act_as((select aaro from ids));
select set_eq($$ select wine_id from public.list_wishes() $$, $$ select unnest(array[w, wa]) from ids $$,
  'list_wishes for Aaro: A''s wishes');
select is((select in_stock from public.list_wishes() where wine_id = (select w from ids)), 3,
  'with A''s stock');

-- ---------------------------------------------------------------- list_drunk
select tests.act_as((select bea from ids));
select set_eq($$ select kind, wine_id, member_name from public.list_drunk() $$,
  $$ values ('cellar'::text, (select wb from ids), 'Bea'::text), ('elsewhere', (select w from ids), 'Bertta') $$,
  'list_drunk for Bea: B''s drinking and tastings only');
select is((select rating from public.list_drunk() where kind = 'cellar' and wine_id = (select wb from ids)), 2::smallint, 'with B''s rating');
select is((select mine from public.list_drunk() where kind = 'cellar' and wine_id = (select wb from ids)), true, 'Bea''s own is mine');

select tests.act_as((select alice from ids));
select set_eq($$ select kind, wine_id, member_name from public.list_drunk() $$,
  $$ values ('cellar'::text, (select wa from ids), 'Alice'::text), ('elsewhere', (select wa from ids), 'Alice'),
            ('elsewhere', (select w from ids), 'Aaro') $$,
  'list_drunk for Alice: A''s drinking and tastings only');

-- ---------------------------------------------------------------- get_wine on the shared wine
select tests.act_as((select bea from ids));
insert into r select 'b_w', public.get_wine((select w from ids));
select is((select j->'wine'->>'producer' from r where k = 'b_w'), 'Shared', 'get_wine: facts for Bea');
select is((select (j->>'in_stock')::int from r where k = 'b_w'), 1, 'get_wine: Bea''s stock 1');
select is((select jsonb_array_length(j->'events') from r where k = 'b_w'), 1, 'get_wine: only B''s event');
select is((select j->'events'->0->>'by' from r where k = 'b_w'), 'Bea', 'by Bea');
select is((select jsonb_array_length(j->'reviews') from r where k = 'b_w'), 1, 'get_wine: only B''s review');
select is((select j->'reviews'->0->>'by' from r where k = 'b_w'), 'Bea', 'by Bea');
select is((select j->'reviews'->0->>'note' from r where k = 'b_w'), 'B says', 'Bea''s note');
select is((select j->'open_wish' from r where k = 'b_w'), 'null'::jsonb, 'get_wine: A''s open wish is not Bea''s');
select is((select jsonb_array_length(j->'tastings') from r where k = 'b_w'), 1, 'get_wine: only B''s tasting');
select is((select j->'tastings'->0->>'by' from r where k = 'b_w'), 'Bertta', 'by Bertta');
select is((select jsonb_array_length(j->'edits') from r where k = 'b_w'), 2, 'get_wine: the whole shared edit history');
select is((select e->>'by' from r, jsonb_array_elements(j->'edits') e where k = 'b_w' and e->>'field' = 'region'),
  'Toinen talous', 'Alice''s edit is by Toinen talous for Bea');
select is((select e->>'by' from r, jsonb_array_elements(j->'edits') e where k = 'b_w' and e->>'field' = 'style'),
  'Bea', 'Bea''s own edit carries her name');
select ok((select bool_and(not (e ? 'member_id')) from r, jsonb_array_elements(j->'edits') e where k = 'b_w'),
  'no edit row has a member_id key');
select set_eq($$ select jsonb_object_keys(e) from r, jsonb_array_elements(j->'edits') e
                 where k = 'b_w' and e->>'field' = 'style' $$,
  array['field', 'old', 'new', 'by', 'at'], 'own household''s edit keeps today''s shape');
select set_eq($$ select jsonb_object_keys(e) from r, jsonb_array_elements(j->'edits') e
                 where k = 'b_w' and e->>'field' = 'region' $$,
  array['field', 'old', 'new', 'by', 'at'], 'another household''s edit has the same keys, no member_id');

select tests.act_as((select alice from ids));
insert into r select 'a_w', public.get_wine((select w from ids));
select is((select (j->>'in_stock')::int from r where k = 'a_w'), 3, 'get_wine: Alice''s stock 3');
select is((select j->'events'->0->>'by' from r where k = 'a_w'), 'Alice', 'Alice sees A''s event');
select is((select jsonb_array_length(j->'events') from r where k = 'a_w'), 1, 'and not B''s');
select is((select j->'reviews'->0->>'by' from r where k = 'a_w'), 'Alice', 'Alice sees A''s review');
select is((select jsonb_array_length(j->'reviews') from r where k = 'a_w'), 1, 'and not B''s');
select is((select j->'open_wish'->>'by' from r where k = 'a_w'), 'Alice', 'Alice sees A''s open wish');
select is((select j->'tastings'->0->>'by' from r where k = 'a_w'), 'Aaro', 'Alice sees Aaro''s tasting');
select is((select e->>'by' from r, jsonb_array_elements(j->'edits') e where k = 'a_w' and e->>'field' = 'style'),
  'Toinen talous', 'Bea''s edit is by Toinen talous for Alice');
select is((select e->>'by' from r, jsonb_array_elements(j->'edits') e where k = 'a_w' and e->>'field' = 'region'),
  'Alice', 'Alice''s own edit carries her name');

-- ---------------------------------------------------------------- get_wine of a wine only A has
select tests.act_as((select bea from ids));
insert into r select 'b_wa', public.get_wine((select wa from ids));
select is((select j->'wine'->>'producer' from r where k = 'b_wa'), 'Aonly', 'get_wine of A''s wine: facts for Bea');
select is((select (j->>'in_stock')::int from r where k = 'b_wa'), 0, 'in_stock 0');
select is((select j->'events' from r where k = 'b_wa'), '[]'::jsonb, 'no events');
select is((select j->'reviews' from r where k = 'b_wa'), '[]'::jsonb, 'no reviews');
select is((select j->'tastings' from r where k = 'b_wa'), '[]'::jsonb, 'no tastings');
select is((select j->'open_wish' from r where k = 'b_wa'), 'null'::jsonb, 'no open wish');

-- ---------------------------------------------------------------- pairing_cellar
select tests.act_as((select bea from ids));
select set_eq($$ select wine_id from public.pairing_cellar() $$, $$ select unnest(array[w, wb]) from ids $$,
  'pairing_cellar for Bea: only B''s wines in stock');
select ok(not exists (select 1 from public.pairing_cellar() where wine_id = (select wa from ids)),
  'pairing_cellar for Bea never returns a wine only A has');
select is((select in_stock from public.pairing_cellar() where wine_id = (select w from ids)), 1, 'with B''s stock');
select is((select ratings from public.pairing_cellar() where wine_id = (select w from ids)),
  '[{"by": "Bea", "rating": 3}]'::jsonb, 'ratings contain only B''s members');

select tests.act_as((select aaro from ids));
select set_eq($$ select wine_id from public.pairing_cellar() $$,
  $$ select unnest(array[w, wa, wundone]) from ids $$, 'pairing_cellar for Aaro: A''s wines');
select is((select ratings from public.pairing_cellar() where wine_id = (select w from ids)),
  '[{"by": "Alice", "rating": 5}]'::jsonb, 'ratings contain only A''s members');

-- ---------------------------------------------------------------- pairing_wine_details
select tests.act_as((select bea from ids));
insert into r select 'b_pd', public.pairing_wine_details(array[(select w from ids), (select wa from ids)]);
select is((select jsonb_array_length(j) from r where k = 'b_pd'), 2, 'pairing_wine_details: facts for any catalog wine');
select is((select j->0->>'style' from r where k = 'b_pd'), 'tanniininen', 'with the shared facts');
select is((select (j->0->>'in_stock')::int from r where k = 'b_pd'), 1, 'B''s stock of the shared wine');
select is((select j->0->'reviews' from r where k = 'b_pd')
            #- '{0,at}', '[{"by": "Bea", "rating": 3, "note": "B says"}]'::jsonb, 'only B''s reviews');
select is((select (j->1->>'in_stock')::int from r where k = 'b_pd'), 0, 'A''s wine: stock 0 for Bea');
select is((select j->1->'reviews' from r where k = 'b_pd'), '[]'::jsonb, 'A''s wine: no reviews for Bea');
select is((select j->1->'last_drunk_at' from r where k = 'b_pd'), 'null'::jsonb, 'A''s wine: never drunk by B');

select tests.act_as((select alice from ids));
insert into r select 'a_pd', public.pairing_wine_details(array[(select wa from ids)]);
select isnt((select j->0->'last_drunk_at' from r where k = 'a_pd'), 'null'::jsonb, 'Alice sees A''s last drunk');
select is((select (j->0->>'in_stock')::int from r where k = 'a_pd'), 1, 'and A''s stock');

-- ---------------------------------------------------------------- a non-member
select tests.act_as_user((select stranger from ids));
select throws_ok($$ select public.list_wines(true) $$, 'P0001', 'not_a_member', 'list_wines: not_a_member');
select throws_ok($$ select public.list_inventory() $$, 'P0001', 'not_a_member', 'list_inventory: not_a_member');
select throws_ok($$ select public.list_wishes() $$, 'P0001', 'not_a_member', 'list_wishes: not_a_member');
select throws_ok($$ select public.list_drunk() $$, 'P0001', 'not_a_member', 'list_drunk: not_a_member');
select throws_ok(format('select public.get_wine(%L)', (select w from ids)), 'P0001', 'not_a_member',
  'get_wine: not_a_member');
select throws_ok($$ select public.pairing_cellar() $$, 'P0001', 'not_a_member', 'pairing_cellar: not_a_member');
select throws_ok(format('select public.pairing_wine_details(array[%L::uuid])', (select w from ids)), 'P0001',
  'not_a_member', 'pairing_wine_details: not_a_member');

select * from finish();
rollback;
