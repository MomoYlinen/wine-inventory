begin;
\ir _helpers.psql
select plan(31);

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

select * from finish();
rollback;
