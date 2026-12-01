begin;
\ir _helpers.psql
select plan(103);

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
select is((select (j->>'created_wish')::boolean from r), true, 'the first wish is created');
update ids set w = (select (j->>'wine_id')::uuid from r), wish = (select (j->>'wish_id')::uuid from r);
delete from r;
insert into r select public.save_scan('wish', null, '{"producer":"Scan Wine","color":"red","vintage":2022}'::jsonb);
select is((select (j->>'wish_id')::uuid from r), (select wish from ids), 'the same call returns the same wish');
select is((select (j->>'created_wine')::boolean from r), false, 'and creates no wine');
select is((select (j->>'created_wish')::boolean from r), false, 'and creates no wish');
select is((select count(*)::int from public.wines where producer = 'Scan Wine'), 1, 'one wine only');
select is((select count(*)::int from public.wine_edits where wine_id = (select w from ids) and field = 'created'), 1,
  'creation is logged once');

-- one open wish per wine, whoever asks
select tests.act_as((select b from ids));
select is((public.save_scan('wish', (select w from ids)))->>'wish_id', (select wish::text from ids),
  'Bob gets Alice''s open wish');
select is((select count(*)::int from public.wishes where wine_id = (select w from ids)), 1, 'still one wish row');
select is((public.save_scan('wish', (select w from ids)))->>'created_wish', 'false', 'Bob creates no wish either');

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

-- a wish-only wine that was bought and then undone stays out of the cellar list
select is((select count(*)::int from public.list_wines(true) where wine_id = (select w from ids)), 0,
  'a wish-only wine whose purchases were all undone is not in list_wines(true)');

-- ---------------------------------------------------------------- read RPCs
create temp table x (k text primary key, v uuid);
grant select, insert, update on x to anon, authenticated, service_role;

-- list_wishes
insert into x select 'gone', (public.save_scan('wish', null, '{"producer":"Gone Wish","color":"white"}'::jsonb)->>'wine_id')::uuid;
select public.remove_wish((select (public.save_scan('wish', (select v from x where k = 'gone'))->>'wish_id')::uuid));
insert into x select 'newer', (public.save_scan('wish', null, '{"producer":"Newer Wish","color":"red"}'::jsonb)->>'wine_id')::uuid;
select tests.act_as_postgres();
update public.wishes set created_at = now() + interval '1 hour' where wine_id = (select v from x where k = 'newer');
select tests.act_as((select b from ids));
select is((select added_by from public.list_wishes() where wine_id = (select w from ids)), 'Alice',
  'list_wishes names who added the wish');
select is((select count(*)::int from public.list_wishes() where wine_id = (select v from x where k = 'gone')), 0,
  'a removed wish is not listed');
select is((select wine_id from public.list_wishes() limit 1), (select v from x where k = 'newer'),
  'list_wishes is newest first');

-- list_drunk
select tests.act_as((select a from ids));
select public.add_bottles(5, null, '{"producer":"Drunk Cellar","color":"red","vintage":2019}'::jsonb, true);
insert into x select 'cellar', (select id from public.wines where producer = 'Drunk Cellar');
insert into x select 'e1', (public.drink_bottle((select v from x where k = 'cellar'), 4)->>'event_id')::uuid;
select tests.act_as((select b from ids));
insert into x select 'e2', (public.drink_bottle((select v from x where k = 'cellar'), 2)->>'event_id')::uuid;
select tests.act_as((select a from ids));
insert into x select 'e3', (public.drink_bottle((select v from x where k = 'cellar'))->>'event_id')::uuid;
insert into x select 'e4', (public.drink_bottle((select v from x where k = 'cellar'))->>'event_id')::uuid;
select public.undo_last();
insert into x select 'ta', (select id from public.tastings where wine_id = (select id from public.wines where producer = 'Scan Taste'));
select tests.act_as((select b from ids));
insert into x select 'tb', (public.save_scan('tasting', (select id from public.wines where producer = 'Scan Taste'))->>'tasting_id')::uuid;
select tests.act_as((select a from ids));
insert into x select 'tu', (public.save_scan('tasting', (select id from public.wines where producer = 'Scan Taste'))->>'tasting_id')::uuid;
select public.undo_tasting((select v from x where k = 'tu'));
select tests.act_as_postgres();
update public.events set occurred_at = now() - interval '5 days' where id = (select v from x where k = 'e1');
update public.events set occurred_at = now() - interval '4 days' where id = (select v from x where k = 'e2');
update public.events set occurred_at = now() - interval '3 days' where id in (select v from x where k in ('e3', 'e4'));
update public.tastings set drunk_at = now() - interval '2 days' where id = (select v from x where k = 'ta');
update public.tastings set drunk_at = now() - interval '1 day' where id = (select v from x where k = 'tb');
insert into public.reviews (wine_id, member_id, event_id, rating)
  values ((select v from x where k = 'cellar'), (select a from ids), null, 3);
insert into public.reviews (wine_id, member_id, event_id, rating)
  values ((select id from public.wines where producer = 'Scan Taste'), (select b from ids), null, 5);
select tests.act_as((select a from ids));
select is((select array_agg(kind) from public.list_drunk() where producer in ('Drunk Cellar', 'Scan Taste')),
  array['elsewhere', 'elsewhere', 'cellar', 'cellar', 'cellar'],
  'list_drunk gives tastings as elsewhere and consumed bottles as cellar');
select is((select array_agg(rating) from public.list_drunk() where producer in ('Drunk Cellar', 'Scan Taste')),
  array[5, null, 3, 2, 4]::smallint[],
  'the rating is the drinker''s: event review, else their general review, else null');
select is((select array_agg(mine) from public.list_drunk() where producer in ('Drunk Cellar', 'Scan Taste')),
  array[false, true, true, false, true],
  'mine is true only for the caller');
select is((select count(*)::int from public.list_drunk() where id in (select v from x where k in ('e4', 'tu'))), 0,
  'undone consumes and tastings are left out');
select is((select count(*)::int from public.list_drunk(now() - interval '3.5 days')), 2,
  'p_before keeps only older rows');
select is((select id from public.list_drunk(now() - interval '3.5 days', 1)), (select v from x where k = 'e2'),
  'p_limit pages, newest first');
select is((select id from public.list_drunk() where producer = 'Scan Taste' limit 1), (select v from x where k = 'tb'),
  'the newest tasting comes first');

-- scan_match
select is((public.scan_match('{"producer":"Scan Wine","color":"red","vintage":2022}'::jsonb))->>'wine_id',
  (select w::text from ids), 'scan_match finds the wine by identity');
select is((public.scan_match('{"producer":"Scan Wine","color":"red","vintage":2022}'::jsonb))->'open_wish', 'true'::jsonb,
  'and reports the open wish');
select is(((public.scan_match('{"producer":"Scan Wine","color":"red","vintage":2022}'::jsonb))->>'last_drunk_at')::timestamptz, now(),
  'and the latest tasting as last_drunk_at');
select is(public.scan_match('{"producer":"Scan Wine","color":"red","vintage":2021}'::jsonb), null, 'another vintage is no match');

-- get_wine
select is((public.get_wine((select w from ids)))->'open_wish'->>'by', 'Alice', 'get_wine shows the open wish');
select is(jsonb_array_length((public.get_wine((select w from ids)))->'tastings'), 1, 'and the live tastings');
select is((public.get_wine((select w from ids)))->'tastings'->0->'mine', 'true'::jsonb, 'marking the caller''s own');
select is((public.get_wine((select v from x where k = 'cellar')))->'open_wish', 'null'::jsonb, 'no wish shows as null');

-- merging moves tastings and wishes
select public.add_bottles(1, null, '{"producer":"Merge Target","color":"red","vintage":2018}'::jsonb, true);
insert into x select 'mt', (select id from public.wines where producer = 'Merge Target');
insert into x select 'md', (public.save_scan('wish', null, '{"producer":"Merge Dup","color":"red","vintage":2018}'::jsonb)->>'wine_id')::uuid;
select public.save_scan('tasting', (select v from x where k = 'md'));
select public.merge_wines((select v from x where k = 'md'), (select v from x where k = 'mt'));
select is(jsonb_array_length((public.get_wine((select v from x where k = 'mt')))->'tastings'), 1, 'the duplicate''s tasting is on the target');
select is((public.get_wine((select v from x where k = 'mt')))->'open_wish'->>'by', 'Alice', 'and so is its open wish');
select is((select count(*)::int from public.list_wishes() where wine_id = (select v from x where k = 'mt')), 1, 'list_wishes lists it against the target');
select is((select count(*)::int from public.list_wishes() where wine_id = (select v from x where k = 'md')), 0, 'not against the merged row');
select is((select count(*)::int from public.list_drunk() where producer = 'Merge Target'), 1, 'list_drunk names the target');
select is((select count(*)::int from public.list_drunk() where producer = 'Merge Dup'), 0, 'not the duplicate');

-- both with an open wish: the target's stays the only open one
insert into x select 'mt2', (public.save_scan('wish', null, '{"producer":"Merge Target Two","color":"red"}'::jsonb)->>'wine_id')::uuid;
insert into x select 'md2', (public.save_scan('wish', null, '{"producer":"Merge Dup Two","color":"red"}'::jsonb)->>'wine_id')::uuid;
select public.merge_wines((select v from x where k = 'md2'), (select v from x where k = 'mt2'));
select is((select count(*)::int from public.wishes where wine_id = (select v from x where k = 'mt2') and closed_at is null), 1,
  'exactly one open wish remains on the target');
select is((select count(*)::int from public.wishes where wine_id = (select v from x where k = 'mt2') and closed_reason = 'removed'), 1,
  'and the duplicate''s wish is closed as removed');

-- a tasting-only wine is reused when bought
select is((public.add_bottles(1, null, '{"producer":"Scan Taste","color":"white","vintage":2021}'::jsonb, true))->>'wine_id',
  (select id::text from public.wines where producer = 'Scan Taste'), 'buying a tasting-only wine reuses its row');

-- notes on scans
insert into x select 'nw', (public.save_scan('wish', null, '{"producer":"Note Wish","color":"red"}'::jsonb, '  for Christmas  ')->>'wine_id')::uuid;
select is((select note from public.wishes where wine_id = (select v from x where k = 'nw') and closed_at is null), 'for Christmas',
  'a new wish stores the trimmed note');
select public.save_scan('wish', (select v from x where k = 'nw'));
select is((select note from public.wishes where wine_id = (select v from x where k = 'nw') and closed_at is null), 'for Christmas',
  'an open wish keeps its note when no note is passed');
select public.save_scan('wish', (select v from x where k = 'nw'), null, '   ');
select is((select note from public.wishes where wine_id = (select v from x where k = 'nw') and closed_at is null), 'for Christmas',
  'a blank note does not replace it');
select public.save_scan('wish', (select v from x where k = 'nw'), null, 'for New Year');
select is((select note from public.wishes where wine_id = (select v from x where k = 'nw') and closed_at is null), 'for New Year',
  'a new note replaces the open wish note');
select is((select count(*)::int from public.wishes where wine_id = (select v from x where k = 'nw')), 1, 'still one wish row');
select public.save_scan('tasting', (select v from x where k = 'nw'), null, 'at Chez Louis');
select is((select note from public.tastings where wine_id = (select v from x where k = 'nw') and note is not null), 'at Chez Louis',
  'a tasting stores its note');
select public.save_scan('tasting', (select v from x where k = 'nw'), null, '');
select is((select count(*)::int from public.tastings where wine_id = (select v from x where k = 'nw') and note is null), 1,
  'a blank tasting note is stored as null');
select throws_ok($$ select public.save_scan('wish', (select v from x where k = 'nw'), null, repeat('a', 501)) $$,
  'P0001', 'note_too_long', 'a note over 500 characters is refused (wish)');
select throws_ok($$ select public.save_scan('tasting', (select v from x where k = 'nw'), null, repeat('a', 501)) $$,
  'P0001', 'note_too_long', 'a note over 500 characters is refused (tasting)');

-- set_wish_note refuses closed wishes
select tests.act_as((select a from ids));
create temp table cw (wine uuid, wish uuid, tasting uuid);
grant select, insert, update on cw to anon, authenticated, service_role;
insert into cw (wine, wish) select (j->>'wine_id')::uuid, (j->>'wish_id')::uuid
  from (select public.save_scan('wish', null, '{"producer":"Scan Closed","color":"red"}'::jsonb) j) q;
select public.remove_wish((select wish from cw));
select throws_ok($$ select public.set_wish_note((select wish from cw), 'late') $$, 'P0001', 'wish_not_found',
  'a closed wish note cannot be edited');

-- restore_tasting
update cw set tasting = (select (public.save_scan('tasting', (select wine from cw), null, 'keep me'))->>'tasting_id')::uuid;
select throws_ok($$ select public.restore_tasting((select tasting from cw)) $$, 'P0001', 'tasting_not_found',
  'a tasting that is not undone cannot be restored');
select public.undo_tasting((select tasting from cw));
select tests.act_as((select b from ids));
select throws_ok($$ select public.restore_tasting((select tasting from cw)) $$, 'P0001', 'tasting_not_found',
  'only your own tasting can be restored');
select tests.act_as((select a from ids));
select is((public.restore_tasting((select tasting from cw)))->>'wine_id', (select wine::text from cw), 'own tasting is restored');
select tests.act_as_postgres();
select is((select undone_at from public.tastings where id = (select tasting from cw)), null, 'restored tasting is live again');
select is((select note from public.tastings where id = (select tasting from cw)), 'keep me', 'restore keeps the note');

-- find_wines finds a withdrawn wine once it has a wish or tasting
select tests.act_as((select a from ids));
create temp table wd (wine uuid);
grant select, insert on wd to anon, authenticated, service_role;
insert into wd select ((public.add_bottles(1, null, '{"producer":"Scan Withdrawn","color":"red"}'::jsonb, true))->>'wine_id')::uuid;
select public.undo_last();
select is((select count(*)::int from public.find_wines('Scan Withdrawn') where wine_id = (select wine from wd)), 0, 'a withdrawn wine is not found');
select public.save_scan('wish', (select wine from wd));
select is((select count(*)::int from public.find_wines('Scan Withdrawn') where wine_id = (select wine from wd)), 1, 'a withdrawn wine with a wish is found');

select * from finish();
rollback;
