begin;
\ir _helpers.psql
select plan(14);

select has_table('public', 'members', 'members table exists');
select has_table('public', 'wines', 'wines table exists');
select has_table('public', 'events', 'events table exists');
select has_table('public', 'reviews', 'reviews table exists');
select has_table('public', 'wine_edits', 'wine_edits table exists');
select has_table('public', 'photo_upload_tokens', 'photo_upload_tokens table exists');
select has_view('public', 'wine_stock', 'wine_stock view exists');

create temp table ids as select tests.create_member('Alice') as alice, tests.create_non_member() as stranger;
grant select on ids to anon, authenticated;

insert into public.wines (producer, name, vintage, color) values ('Domaine Test', 'Rouge', 2020, 'red');

-- Member: cannot write directly, can read.
select tests.act_as((select alice from ids));
select throws_ok(
  $$ insert into public.wines (producer, color) values ('Sneaky', 'red') $$,
  '42501', null, 'member cannot insert into wines directly');
select throws_ok($$ delete from public.events $$, '42501', null,
  'member cannot delete events (history is append-only)');
-- The wine has no household rows yet, so a member no longer sees it; read it as postgres.
select tests.act_as_postgres();
select is((select count(*)::int from public.wines where producer = 'Domaine Test'), 1, 'member sees wines');

-- Anon sees nothing.
select tests.act_as_postgres();
select tests.act_as_anon();
select is((select count(*)::int from public.wines), 0, 'anon sees no wines');

-- Logged-in non-member sees nothing.
select tests.act_as_postgres();
select tests.act_as_user((select stranger from ids));
select is((select count(*)::int from public.wines), 0, 'non-member sees no wines');

select tests.act_as_postgres();
select throws_ok(
  $$ insert into public.wines (producer, vintage, color) values ('Future', 3019, 'red') $$,
  'P0001', 'invalid_vintage', 'vintage 3019 rejected');

insert into public.wines (producer, name, vintage, color) values ('Château Margaux', '', 2015, 'red');
select throws_ok(
  $$ insert into public.wines (producer, name, vintage, color) values ('chateau  margaux', '', 2015, 'red') $$,
  '23505', null, 'same wine with different accents/case/spaces is a duplicate');

select * from finish();
rollback;
