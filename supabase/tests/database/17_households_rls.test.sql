begin;
\ir _helpers.psql
select plan(23);

create temp table ids (alice uuid, aaro uuid, bea uuid, ha uuid, hb uuid, wine uuid);
grant select on ids to anon, authenticated;
insert into ids (bea, hb) select tests.create_member('Bea', h), h from (select tests.create_household('B') as h) x;
update ids set ha = tests.create_household('A');
update ids set alice = tests.create_member('Alice', ha), aaro = tests.create_member('Aaro', ha);
insert into public.wines (producer, name, vintage, color) values ('P', 'W', 2020, 'red');
update ids set wine = (select id from public.wines where producer = 'P' and name = 'W');

-- Household A's data, written as postgres.
insert into public.events (wine_id, member_id, type, qty_delta) select wine, alice, 'purchase', 3 from ids;
insert into public.reviews (wine_id, member_id, rating) select wine, alice, 4 from ids;
insert into public.wishes (wine_id, member_id) select wine, alice from ids;
insert into public.tastings (wine_id, member_id, note) select wine, alice, 'nice' from ids;
insert into public.wine_edits (wine_id, member_id, field, old_value, new_value)
  select wine, alice, 'region', to_jsonb('x'::text), to_jsonb('y'::text) from ids;

select tests.act_as((select bea from ids));
select is((select count(*)::int from public.events), 0, 'Bea sees no events of A');
select is((select count(*)::int from public.reviews), 0, 'Bea sees no reviews of A');
select is((select count(*)::int from public.wishes), 0, 'Bea sees no wishes of A');
select is((select count(*)::int from public.tastings), 0, 'Bea sees no tastings of A');
select is((select count(*)::int from public.wine_edits), 0, 'Bea sees no wine_edits of A');
select is((select count(*)::int from public.wines), 0, 'Bea sees no wine A uses');
select is((select count(*)::int from public.members where name in ('Alice', 'Aaro')), 0, 'Bea sees no members of A');
select is((select count(*)::int from public.households where name = 'A'), 0, 'Bea does not see household A');
select is((select count(*)::int from public.wine_stock where household_id = (select ha from ids)), 0,
  'Bea sees no stock row of A');

select tests.act_as((select aaro from ids));
select is((select count(*)::int from public.events), 1, 'Aaro sees the events');
select is((select count(*)::int from public.reviews), 1, 'Aaro sees the review');
select is((select count(*)::int from public.wishes), 1, 'Aaro sees the wish');
select is((select count(*)::int from public.tastings), 1, 'Aaro sees the tasting');
select is((select count(*)::int from public.wine_edits), 1, 'Aaro sees the wine_edit');
select is((select count(*)::int from public.wines), 1, 'Aaro sees the wine');
select is((select count(*)::int from public.members), 2, 'Aaro sees Alice and himself, not Bea');
select is((select count(*)::int from public.households), 1, 'Aaro sees only household A');
select is((select in_stock from public.wine_stock where wine_id = (select wine from ids)), 3,
  'Aaro sees the household stock');

select tests.act_as_postgres();
select is(private.household_stock((select wine from ids), (select ha from ids)), 3, 'household stock of A is 3');
select is(private.household_stock((select wine from ids), (select hb from ids)), 0, 'household stock of B is 0');

select tests.act_as((select bea from ids));
select is(private.stock_of((select wine from ids)), 0, 'stock_of is the caller''s household stock');

select tests.act_as_anon();
select throws_ok($$ select private.stock_of((select wine from ids)) $$, '42501', null, 'anon cannot execute stock_of');

-- A role other than the owner inserting without household_id gets the member's household from the trigger.
-- label_reads has had no insert in this transaction, so its trigger runs first as service_role here.
select tests.act_as_postgres();
grant select on ids to service_role;
set local role service_role;
insert into public.label_reads (member_id, day) select aaro, current_date from ids;
select tests.act_as_postgres();
select is((select household_id from public.label_reads where member_id = (select aaro from ids)), (select ha from ids),
  'a non-owner insert without household_id gets the member''s household');

select * from finish();
rollback;
