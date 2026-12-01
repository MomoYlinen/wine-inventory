begin;
\ir _helpers.psql
select plan(55);

create temp table ids (a uuid, b uuid, n uuid, w uuid, wish uuid, t uuid);
grant select, update on ids to anon, authenticated, service_role;
insert into ids (a, b, n) values (tests.create_member('Alice'), tests.create_member('Bob'), tests.create_non_member());

select has_table('public', 'wishes', 'wishes exists');
select has_table('public', 'tastings', 'tastings exists');

-- save_scan: wish with a new wine
select tests.act_as((select a from ids));
create temp table r (j jsonb);
grant select, insert on r to anon, authenticated, service_role;
insert into r select public.save_scan('wish', null, '{"producer":"Scan Wine","color":"red","vintage":2022}'::jsonb);
select is((select (j->>'created_wine')::boolean from r), true, 'a new wine is created');
update ids set w = (select (j->>'wine_id')::uuid from r), wish = (select (j->>'wish_id')::uuid from r);
delete from r;
insert into r select public.save_scan('wish', null, '{"producer":"Scan Wine","color":"red","vintage":2022}'::jsonb);
select is((select (j->>'wish_id')::uuid from r), (select wish from ids), 'the same call returns the same wish');
select is((select (j->>'created_wine')::boolean from r), false, 'and creates no wine');
select is((select count(*)::int from public.wines where producer = 'Scan Wine'), 1, 'one wine only');
select is((select count(*)::int from public.wine_edits where wine_id = (select w from ids) and field = 'created'), 1,
  'creation is logged once');

-- one open wish per wine, whoever asks
select tests.act_as((select b from ids));
select is((public.save_scan('wish', (select w from ids)))->>'wish_id', (select wish::text from ids),
  'Bob gets Alice''s open wish');
select is((select count(*)::int from public.wishes where wine_id = (select w from ids)), 1, 'still one wish row');

-- RLS
select is((select count(*)::int from public.wishes), 1, 'a member can read the wishes');
select throws_ok($$ insert into public.wishes (wine_id, member_id) values ((select w from ids), (select b from ids)) $$,
  '42501', null, 'direct insert into wishes is refused');
select throws_ok($$ insert into public.tastings (wine_id, member_id) values ((select w from ids), (select b from ids)) $$,
  '42501', null, 'direct insert into tastings is refused');
select tests.act_as_user((select n from ids));
select is((select count(*)::int from public.wishes), 0, 'a non-member sees no wishes');

-- tastings
select tests.act_as((select a from ids));
insert into r select public.save_scan('tasting', (select w from ids));
select public.save_scan('tasting', (select w from ids));
select is((select count(*)::int from public.tastings where wine_id = (select w from ids)), 2, 'every tasting inserts a row');
update ids set t = (select (j->>'tasting_id')::uuid from r where j ? 'tasting_id');

-- errors
select throws_ok($$ select public.save_scan('other', (select w from ids)) $$, 'P0001', 'invalid_kind', 'unknown kind');
select throws_ok($$ select public.save_scan('wish', null, '{"producer":"No Color"}'::jsonb) $$, 'P0001', 'missing_field', 'color is required');
select throws_ok($$ select public.save_scan('wish', null, '{"producer":"X","color":"red","bogus":1}'::jsonb) $$,
  'P0001', 'unknown_field', 'unknown key is refused');
select throws_ok($$ select public.save_scan('wish', null, '{"producer":"X","color":"pink"}'::jsonb) $$,
  'P0001', 'invalid_color', 'bad color is refused');
select throws_ok($$ select public.save_scan('wish', null, '{"producer":"X","color":"red","abv":"lots"}'::jsonb) $$,
  'P0001', 'invalid_value', 'bad value is refused');

-- remove / reopen / note
select is((public.remove_wish((select wish from ids)))->>'wine_id', (select w::text from ids), 'remove_wish answers the wine');
select tests.act_as_postgres();
select is((select closed_reason from public.wishes where id = (select wish from ids)), 'removed', 'closed as removed');
select tests.act_as((select a from ids));
select throws_ok($$ select public.remove_wish((select wish from ids)) $$, 'P0001', 'wish_not_found', 'a closed wish cannot be removed again');
select lives_ok($$ select public.reopen_wish((select wish from ids)) $$, 'a removed wish can be reopened');
select is((select closed_at from public.wishes where id = (select wish from ids)), null, 'reopened wish is open');
select throws_ok($$ select public.reopen_wish((select wish from ids)) $$, 'P0001', 'wish_not_found', 'an open wish cannot be reopened');
select throws_ok($$ select public.set_wish_note((select wish from ids), repeat('x', 501)) $$, 'P0001', 'note_too_long', 'note over 500');
select public.set_wish_note((select wish from ids), 'good with lamb');
select is((select note from public.wishes where id = (select wish from ids)), 'good with lamb', 'note is stored');
select public.set_wish_note((select wish from ids), '  ');
select is((select note from public.wishes where id = (select wish from ids)), null, 'blank note becomes null');

-- undo_tasting
select tests.act_as((select b from ids));
select throws_ok($$ select public.undo_tasting((select t from ids)) $$, 'P0001', 'tasting_not_found', 'only your own tasting');
select tests.act_as((select a from ids));
select is((public.undo_tasting((select t from ids)))->>'wine_id', (select w::text from ids), 'own tasting can be undone');
select tests.act_as_postgres();
select isnt((select undone_at from public.tastings where id = (select t from ids)), null, 'undone_at is set');


-- reopen_wish is refused when another wish is open for the wine
select tests.act_as((select a from ids));
select public.remove_wish((select wish from ids));
create temp table r2 (j jsonb);
grant select, insert on r2 to anon, authenticated, service_role;
insert into r2 select public.save_scan('wish', (select w from ids));
select isnt((select (j->>'wish_id')::uuid from r2), (select wish from ids), 'a new wish opens after the old one was removed');
select throws_ok($$ select public.reopen_wish((select wish from ids)) $$, 'P0001', 'wish_not_found',
  'a removed wish is not reopened while another is open');
select public.remove_wish((select (j->>'wish_id')::uuid from r2));
select public.reopen_wish((select wish from ids));

-- never-stocked wines stay out of the cellar lists, but are found by name
insert into r select public.save_scan('tasting', null, '{"producer":"Scan Taste","color":"white","vintage":2021}'::jsonb);
select is((select count(*)::int from public.list_wines(true) where producer in ('Scan Wine', 'Scan Taste')), 0,
  'list_wines(true) hides wish-only and tasting-only wines');
select is((select count(*)::int from public.list_inventory() where producer in ('Scan Wine', 'Scan Taste')), 0,
  'list_inventory hides them too');
select is((select count(*)::int from public.find_wines('Scan Wine') where wine_id = (select w from ids)), 1,
  'find_wines still finds the wish-only wine');
select is((select count(*)::int from public.find_wines('Scan Taste') where producer = 'Scan Taste'), 1,
  'find_wines still finds the tasting-only wine');

-- buying the same wine reuses the never-stocked row and closes the wish
delete from r;
insert into r select public.add_bottles(2, null, '{"producer":"Scan Wine","color":"red","vintage":2022}'::jsonb, true);
select is((select j->>'status' from r), 'created', 'a never-stocked wine is reused, not exact_duplicate');
select is((select (j->>'wine_id')::uuid from r), (select w from ids), 'same wine row');
select is((select (j->>'closed_wish_id')::uuid from r), (select wish from ids), 'the answer names the closed wish');
select is((select closed_reason from public.wishes where id = (select wish from ids)), 'bought', 'the wish is closed as bought');
select is((select count(*)::int from public.wines where producer = 'Scan Wine'), 1, 'still one wine row');
select is((select count(*)::int from public.list_wines(true) where wine_id = (select w from ids)), 1,
  'after a purchase the wine is in the cellar list');
select is((select count(*)::int from public.list_inventory() where wine_id = (select w from ids)), 1,
  'and in list_inventory');
select throws_ok($$ select public.reopen_wish((select wish from ids)) $$, 'P0001', 'wish_not_found',
  'a wish closed as bought cannot be reopened by hand');

-- undo of that purchase reopens the wish
select public.undo_last();
select is((select closed_at from public.wishes where id = (select wish from ids)), null, 'undo_last reopens the wish');
select is((select closed_by_event from public.wishes where id = (select wish from ids)), null, 'and clears closed_by_event');

-- adding bottles to an existing wine closes its open wish
delete from r;
insert into r select public.add_bottles(1, (select w from ids));
select is((select j->>'status' from r), 'added', 'added to the existing wine');
select is((select (j->>'closed_wish_id')::uuid from r), (select wish from ids), 'the open wish is closed');
select is((select closed_reason from public.wishes where id = (select wish from ids)), 'bought', 'as bought');
delete from r;
insert into r select public.add_bottles(1, (select w from ids));
select is((select j->'closed_wish_id' from r), 'null'::jsonb, 'with no open wish closed_wish_id is null');
select public.undo_last();
select is((select closed_reason from public.wishes where id = (select wish from ids)), 'bought',
  'undoing a later purchase leaves the wish closed');
select public.undo_last();
select is((select closed_at from public.wishes where id = (select wish from ids)), null, 'undoing the closing purchase reopens it');

-- a wish opened in between keeps the old one closed
select public.add_bottles(1, (select w from ids));
insert into r2 select public.save_scan('wish', (select w from ids));
select public.undo_last();
select isnt((select closed_at from public.wishes where id = (select wish from ids)), null,
  'undo does not reopen a wish while another is open');
select is((select count(*)::int from public.wishes where wine_id = (select w from ids) and closed_at is null), 1,
  'one open wish per wine');

select * from finish();
rollback;
