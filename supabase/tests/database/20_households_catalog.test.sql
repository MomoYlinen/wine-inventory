begin;
\ir _helpers.psql
select plan(40);

-- Household A: Alice and Aaro. Household B: Bea and Bertta.
-- w: both hold it. w2: only A holds it. wfree: nobody has a row on it.
-- d (duplicate) and t (target) for the merge: A has 2 on d, 1 on t, an open wish on d and on t, a tasting on d;
-- B has 1 on d, a review on d and an open wish on d.
-- d2 and t2 for a second merge: A and B each have an open wish on both, so each household's d2 wish yields.
create temp table ids (alice uuid, aaro uuid, bea uuid, bertta uuid, ha uuid, hb uuid,
                       w uuid, w2 uuid, wfree uuid, d uuid, t uuid,
                       wish_a_d uuid, wish_a_t uuid, wish_b_d uuid, review_b uuid, tasting_a uuid,
                       d2 uuid, t2 uuid, wish_a_d2 uuid, wish_b_d2 uuid);
grant select, update on ids to anon, authenticated, service_role;
create temp table r (k text, j jsonb);
grant select, insert on r to anon, authenticated, service_role;

insert into ids (ha, hb) values (tests.create_household('A'), tests.create_household('B'));
update ids set alice = tests.create_member('Alice', ha), aaro = tests.create_member('Aaro', ha),
               bea = tests.create_member('Bea', hb), bertta = tests.create_member('Bertta', hb);

insert into public.wines (producer, name, vintage, color, region) values
  ('Shared', 'Both', 2018, 'red', 'Rioja'),
  ('Aonly', 'A', 2018, 'red', 'Rioja'),
  ('Nobody', 'N', 2018, 'red', 'Rioja'),
  ('Dup', 'D', 2015, 'red', 'Rioja'),
  ('Target', 'T', 2015, 'red', 'Rioja'),
  ('Dup2', 'D', 2016, 'red', 'Rioja'),
  ('Target2', 'T', 2016, 'red', 'Rioja');
update ids set w = (select id from public.wines where producer = 'Shared'),
               w2 = (select id from public.wines where producer = 'Aonly'),
               wfree = (select id from public.wines where producer = 'Nobody'),
               d = (select id from public.wines where producer = 'Dup'),
               t = (select id from public.wines where producer = 'Target'),
               d2 = (select id from public.wines where producer = 'Dup2'),
               t2 = (select id from public.wines where producer = 'Target2');

insert into public.events (wine_id, member_id, type, qty_delta) select w, alice, 'purchase', 2 from ids;
insert into public.events (wine_id, member_id, type, qty_delta) select w, bea, 'purchase', 1 from ids;
insert into public.events (wine_id, member_id, type, qty_delta) select w2, alice, 'purchase', 1 from ids;

-- Merge fixture
insert into public.events (wine_id, member_id, type, qty_delta) select d, alice, 'purchase', 2 from ids;
insert into public.events (wine_id, member_id, type, qty_delta) select t, alice, 'purchase', 1 from ids;
insert into public.events (wine_id, member_id, type, qty_delta) select d, bea, 'purchase', 1 from ids;
with x as (insert into public.wishes (wine_id, member_id) select d, aaro from ids returning id)
  update ids set wish_a_d = (select id from x);
with x as (insert into public.wishes (wine_id, member_id) select t, alice from ids returning id)
  update ids set wish_a_t = (select id from x);
with x as (insert into public.tastings (wine_id, member_id) select d, aaro from ids returning id)
  update ids set tasting_a = (select id from x);
with x as (insert into public.wishes (wine_id, member_id) select d, bertta from ids returning id)
  update ids set wish_b_d = (select id from x);
with x as (insert into public.reviews (wine_id, member_id, rating, note) select d, bertta, 4, 'B on d' from ids
           returning id)
  update ids set review_b = (select id from x);

-- Second merge fixture
with x as (insert into public.wishes (wine_id, member_id) select d2, aaro from ids returning id)
  update ids set wish_a_d2 = (select id from x);
insert into public.wishes (wine_id, member_id) select t2, alice from ids;
with x as (insert into public.wishes (wine_id, member_id) select d2, bertta from ids returning id)
  update ids set wish_b_d2 = (select id from x);
insert into public.wishes (wine_id, member_id) select t2, bea from ids;

-- ---------------------------------------------------------------- update_wine on a shared wine
select tests.act_as((select bea from ids));
select throws_ok($$ select public.update_wine((select w from ids), '{"vintage": 2019}') $$,
  'P0001', 'shared_identity', 'Bea cannot change the vintage of a wine A also holds');
select throws_ok($$ select public.update_wine((select w from ids), '{"producer": "Other"}') $$,
  'P0001', 'shared_identity', 'nor its producer');
select throws_ok($$ select public.update_wine((select w from ids), '{"name": "Other", "region": "X"}') $$,
  'P0001', 'shared_identity', 'nor its name, even together with a fact');

select tests.act_as_postgres();
select is((select (producer, name, vintage, region)::text from public.wines where id = (select w from ids)),
  ('Shared', 'Both', 2018, 'Rioja')::text, 'the shared wine is unchanged');
select is((select count(*)::int from public.wine_edits where wine_id = (select w from ids)), 0,
  'and no edit was recorded');

select tests.act_as((select bea from ids));
select is(public.update_wine((select w from ids), '{"region": "X"}')->'changed', '["region"]'::jsonb,
  'Bea can change a fact of the shared wine');
select is(public.update_wine((select w from ids), '{"producer": "Shared", "name": "Both", "vintage": 2018, "style": "kevyt"}')->'changed',
  '["style"]'::jsonb, 'identity fields with their current values are not an identity change');

select tests.act_as((select alice from ids));
insert into r select 'a_w', public.get_wine((select w from ids));
select is((select j->'wine'->>'region' from r where k = 'a_w'), 'X', 'Alice sees region X');
select is((select e->>'by' from r, jsonb_array_elements(j->'edits') e where k = 'a_w' and e->>'field' = 'region'),
  'Toinen talous', 'the edit is by Toinen talous for Alice');

-- Alice is refused too: B holds the wine.
select throws_ok($$ select public.update_wine((select w from ids), '{"vintage": 2019}') $$,
  'P0001', 'shared_identity', 'Alice cannot change the identity either');

-- ---------------------------------------------------------------- update_wine on a household's own wine
select is(public.update_wine((select w2 from ids), '{"vintage": 2019}')->'changed', '["vintage"]'::jsonb,
  'Alice changes the vintage of a wine only A holds');
select is((select vintage from public.wines where id = (select w2 from ids)), 2019, 'the vintage is 2019');

select tests.act_as((select bea from ids));
select is(public.update_wine((select wfree from ids), '{"producer": "Somebody"}')->'changed', '["producer"]'::jsonb,
  'a wine no household has rows on can be renamed');

-- ---------------------------------------------------------------- merge_wines across households
-- Every row on d before the merge, with its household.
select tests.act_as_postgres();
create temp table moved (tbl text, id uuid, household_id uuid);
insert into moved
  select 'events', id, household_id from public.events where wine_id = (select d from ids)
  union all select 'reviews', id, household_id from public.reviews where wine_id = (select d from ids)
  union all select 'wishes', id, household_id from public.wishes where wine_id = (select d from ids)
  union all select 'tastings', id, household_id from public.tastings where wine_id = (select d from ids);

select tests.act_as((select bea from ids));
insert into r select 'merge', public.merge_wines((select d from ids), (select t from ids));
select is((select (j->>'in_stock')::int from r where k = 'merge'), 1, 'the response stock is B''s only');
select is((select (j->>'target_id')::uuid from r where k = 'merge'), (select t from ids), 'the response names t');

select tests.act_as_postgres();
select is(private.household_stock((select t from ids), (select ha from ids)), 3, 'A stock on t: 1 + 2');
select is(private.household_stock((select t from ids), (select hb from ids)), 1, 'B stock on t: 0 + 1');
select is((select count(*)::int from public.events where wine_id = (select d from ids)), 0, 'no events left on d');
select is((select count(distinct household_id)::int from moved), 2, 'rows of both households were on d');
select is_empty($$
  select m.tbl, m.id from moved m
  where m.household_id is distinct from case m.tbl
          when 'events' then (select household_id from public.events where id = m.id)
          when 'reviews' then (select household_id from public.reviews where id = m.id)
          when 'wishes' then (select household_id from public.wishes where id = m.id)
          when 'tastings' then (select household_id from public.tastings where id = m.id) end $$,
  'every moved row has the household it had before the merge');
select is((select count(*)::int from public.events e join ids on e.wine_id = ids.t and e.household_id = ids.hb), 1,
  'B''s event is on t in B');

select is((select count(*)::int from public.wishes s join ids on s.wine_id = ids.t
           where s.household_id = ids.ha and s.closed_at is null), 1, 'A has exactly one open wish on t');
select is((select id from public.wishes s join ids on s.wine_id = ids.t
           where s.household_id = ids.ha and s.closed_at is null), (select wish_a_t from ids),
  'the open one is A''s wish that was already on t');
select is((select (wine_id, household_id, closed_reason)::text from public.wishes where id = (select wish_a_d from ids)),
  (select (t, ha, 'removed')::text from ids), 'A''s duplicate wish moved to t in A, closed as removed');
select ok((select closed_at is not null and closed_by is null from public.wishes where id = (select wish_a_d from ids)),
  'closed by nobody: Bea is not a member of A');
select is((select (wine_id, household_id)::text from public.wishes where id = (select wish_b_d from ids)),
  (select (t, hb)::text from ids), 'B''s wish moved to t in B');
select ok((select closed_at is null from public.wishes where id = (select wish_b_d from ids)), 'and is still open');

select is((select (wine_id, household_id)::text from public.reviews where id = (select review_b from ids)),
  (select (t, hb)::text from ids), 'B''s review moved to t in B');
select is((select (wine_id, household_id)::text from public.tastings where id = (select tasting_a from ids)),
  (select (t, ha)::text from ids), 'A''s tasting moved to t in A');
select is((select merged_into from public.wines where id = (select d from ids)), (select t from ids),
  'd is merged into t');

-- Both households yield an open wish in one merge: the caller's is closed by the caller, the other's by nobody.
select tests.act_as((select bea from ids));
select is(public.merge_wines((select d2 from ids), (select t2 from ids))->>'target_id', (select t2::text from ids),
  'Bea merges d2 into t2');
select tests.act_as_postgres();
select is((select (wine_id, closed_reason, closed_by)::text from public.wishes where id = (select wish_b_d2 from ids)),
  (select (t2, 'removed', bea)::text from ids), 'B''s yielded wish is closed as removed by Bea, the caller');
select is((select (wine_id, closed_reason, closed_by is null)::text from public.wishes
           where id = (select wish_a_d2 from ids)),
  (select (t2, 'removed', true)::text from ids), 'A''s yielded wish is closed as removed by nobody');

select tests.act_as((select alice from ids));
select is((public.get_wine((select t from ids))->>'in_stock')::int, 3, 'Alice sees 3 on t');
select is((public.get_wine((select t from ids))->'open_wish'->>'id')::uuid, (select wish_a_t from ids),
  'Alice sees her open wish on t');

-- A merge where the caller's household uses neither wine is refused (ruling R8); one it uses is merged as before.
select tests.act_as_postgres();
insert into public.wines (producer, name, vintage, color) values ('Dup3', 'D', 2017, 'red'), ('Target3', 'T', 2017, 'red');
alter table ids add column d3 uuid, add column t3 uuid;
update ids set d3 = (select id from public.wines where producer = 'Dup3'),
               t3 = (select id from public.wines where producer = 'Target3');
insert into public.events (wine_id, member_id, type, qty_delta) select d3, alice, 'purchase', 1 from ids;
insert into public.events (wine_id, member_id, type, qty_delta) select t3, alice, 'purchase', 1 from ids;

select tests.act_as((select bea from ids));
select throws_ok(
  $$ select public.merge_wines((select d3 from ids), (select t3 from ids)) $$,
  'P0001', 'invalid_merge', 'Bea cannot merge two wines only A uses');
select tests.act_as_postgres();
select ok((select merged_into is null from public.wines where id = (select d3 from ids)), 'Dup3 is not merged');
select is((select count(*)::int from public.events where wine_id = (select d3 from ids)), 1,
  'A''s event is still on Dup3');

select tests.act_as((select bea from ids));
select is(public.merge_wines((select d3 from ids), (select w from ids))->>'target_id',
  (select w::text from ids), 'Bea can merge A''s Dup3 into w, which B uses');
select tests.act_as_postgres();
select is((select count(*)::int from public.events e join ids on e.wine_id = ids.w and e.household_id = ids.ha), 2,
  'A''s Dup3 event moved to w in A');

select * from finish();
rollback;
