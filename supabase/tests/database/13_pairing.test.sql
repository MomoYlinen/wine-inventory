begin;
\ir _helpers.psql
select plan(64);

create temp table ids (a uuid, b uuid, n uuid, w uuid, w_fin uuid, w_dup uuid, w_wd uuid, c uuid, c2 uuid, cnt int);
grant select, update on ids to anon, authenticated, service_role;
insert into ids (a, b, n) values (tests.create_member('Alice'), tests.create_member('Bob'), tests.create_non_member());

-- ---------------------------------------------------------------- fixtures
select tests.act_as((select a from ids));
update ids set w = ((public.add_bottles(3, null,
  '{"producer":"Pairing Stocked","name":"Cuvee","color":"red","vintage":2018,"country":"France","region":"Rhone",
    "appellation":"Cote-Rotie","grapes":[{"name":"Syrah","pct":100}],"drink_from":2024,"drink_until":2034,
    "style":"Full-bodied","pairings":["lamb","game"],"description":"Peppery.","abv":13.5,
    "ref_price":29.9,"ref_price_currency":"EUR"}'::jsonb, true))->>'wine_id')::uuid;
-- a finished wine
update ids set w_fin = ((public.add_bottles(1, null, '{"producer":"Pairing Finished","color":"white","vintage":2019}'::jsonb, true))->>'wine_id')::uuid;
select public.drink_bottle((select w_fin from ids));
-- a wine whose duplicate is merged into the stocked one
update ids set w_dup = ((public.add_bottles(1, null, '{"producer":"Pairing Duplicate","color":"red","vintage":2018}'::jsonb, true))->>'wine_id')::uuid;
select public.merge_wines((select w_dup from ids), (select w from ids));
-- a withdrawn wine (its only event is undone)
update ids set w_wd = ((public.add_bottles(2, null, '{"producer":"Pairing Withdrawn","color":"red","vintage":2015}'::jsonb, true))->>'wine_id')::uuid;
select public.undo_last();
-- a photo with its kind
select tests.act_as_postgres();
set local role service_role;
select public.set_label_photo((select w from ids), (select w::text || '-1.jpg' from ids), (select a from ids), 'web');
select tests.act_as((select a from ids));

-- ---------------------------------------------------------------- pairing_cellar
select is((select count(*)::int from public.pairing_cellar() where wine_id = (select w from ids)), 1, 'a stocked wine is listed');
select is((select to_jsonb(c) - 'wine_id' from public.pairing_cellar() c where wine_id = (select w from ids)),
  jsonb_build_object('producer', 'Pairing Stocked', 'name', 'Cuvee', 'vintage', 2018, 'color', 'red',
    'country', 'France', 'region', 'Rhone', 'appellation', 'Cote-Rotie',
    'grapes', '[{"name":"Syrah","pct":100}]'::jsonb, 'drink_from', 2024, 'drink_until', 2034, 'in_stock', 4,
    'label_photo_path', (select w::text || '-1.jpg' from ids), 'label_photo_kind', 'web',
    'style', 'Full-bodied', 'pairings', '["lamb","game"]'::jsonb, 'ratings', '[]'::jsonb),
  'with its grapes, drinking window, stock, photo kind, style, pairings and no ratings yet');
select is((select count(*)::int from public.pairing_cellar() where wine_id = (select w_fin from ids)), 0, 'a finished wine is left out');
select is((select count(*)::int from public.pairing_cellar() where wine_id = (select w_dup from ids)), 0, 'a merged wine is left out');
select is((select count(*)::int from public.pairing_cellar() where wine_id = (select w_wd from ids)), 0, 'a withdrawn wine is left out');
select is((select array_agg(wine_id) from public.pairing_cellar()), (select array_agg(wine_id order by wine_id) from public.pairing_cellar()),
  'the cellar is ordered by wine_id');
select tests.act_as_anon();
select throws_ok($$ select * from public.pairing_cellar() $$, '42501', null, 'anon cannot read the cellar');
select tests.act_as_user((select n from ids));
select throws_ok($$ select * from public.pairing_cellar() $$, 'P0001', 'not_a_member', 'a non-member cannot read the cellar');

-- ---------------------------------------------------------------- pairing_wine_details
select tests.act_as((select a from ids));
select public.review_wine((select w from ids), 4, 'Good with lamb');
select tests.act_as((select b from ids));
select public.review_wine((select w from ids), 5, 'Lovely');
select public.drink_bottle((select w from ids), 2, 'Corked');
select public.undo_last();  -- Bob's drink and its review are undone
select tests.act_as((select a from ids));
select public.drink_bottle((select w from ids));
select tests.act_as_postgres();
update public.reviews set created_at = now() - interval '1 day'
where wine_id = (select w from ids) and member_id = (select a from ids);
update public.events set occurred_at = now() - interval '2 days'
where wine_id = (select w from ids) and type = 'consume' and undone_at is null;
select tests.act_as((select b from ids));

select is(jsonb_typeof(public.pairing_wine_details(array[(select w from ids)])), 'array', 'details are a JSON array');
select is((public.pairing_wine_details(array[(select w from ids)])->0) - 'reviews' - 'last_drunk_at',
  jsonb_build_object('wine_id', (select w from ids), 'style', 'Full-bodied', 'pairings', '["lamb","game"]'::jsonb,
    'description', 'Peppery.', 'abv', 13.5, 'ref_price', 29.90, 'ref_price_currency', 'EUR',
    'drink_from', 2024, 'drink_until', 2034, 'in_stock', 3),
  'style, pairings, description, price, window and stock');
select is((select array_agg(r->>'by') from jsonb_array_elements(public.pairing_wine_details(array[(select w from ids)])->0->'reviews') r),
  array['Bob', 'Alice'], 'both members'' reviews with names, newest first, the undone one left out');
select is(public.pairing_wine_details(array[(select w from ids)])->0->'reviews'->1,
  jsonb_build_object('by', 'Alice', 'rating', 4, 'note', 'Good with lamb',
    'at', (select to_jsonb(created_at) from public.reviews where wine_id = (select w from ids) and member_id = (select a from ids))),
  'a review has by, rating, note and at');
select is((public.pairing_wine_details(array[(select w from ids)])->0->>'last_drunk_at')::timestamptz,
  (select max(occurred_at) from public.events where wine_id = (select w from ids) and type = 'consume' and undone_at is null),
  'last_drunk_at is the newest drink that is not undone');
select is(public.pairing_wine_details(array[(select w_fin from ids)])->0->>'last_drunk_at' is not null, true, 'a finished wine has a last drink too');
select is(public.pairing_wine_details(array[(select w_fin from ids)])->0->'reviews', '[]'::jsonb, 'a wine without reviews has an empty list');
select is(public.pairing_wine_details(array[(select w from ids), gen_random_uuid()]) -> 1, null, 'an unknown id is skipped');
select is(jsonb_array_length(public.pairing_wine_details(array[(select w from ids), gen_random_uuid()])), 1, 'one object for the known wine');
select is(jsonb_array_length(public.pairing_wine_details(array[(select w from ids), (select w_dup from ids)])), 1, 'a merged wine is skipped');
select throws_ok($$ select public.pairing_wine_details('{}'::uuid[]) $$, 'P0001', 'invalid_value', 'no ids is invalid');
select throws_ok($$ select public.pairing_wine_details(array(select gen_random_uuid() from generate_series(1, 9))) $$,
  'P0001', 'invalid_value', 'nine ids are too many');
select lives_ok($$ select public.pairing_wine_details(array(select gen_random_uuid() from generate_series(1, 8))) $$, 'eight ids are fine');
select throws_ok($$ select public.pairing_wine_details(array[array(select gen_random_uuid() from generate_series(1, 9))]) $$,
  'P0001', 'invalid_value', 'a two-dimensional array of nine ids is too many');
select tests.act_as_anon();
select throws_ok($$ select public.pairing_wine_details(array[gen_random_uuid()]) $$, '42501', null, 'anon cannot read details');
select tests.act_as_user((select n from ids));
select throws_ok($$ select public.pairing_wine_details(array[gen_random_uuid()]) $$, 'P0001', 'not_a_member', 'a non-member cannot read details');

-- ---------------------------------------------------------------- pairing_cellar ratings
select tests.act_as((select a from ids));
select is((select ratings from public.pairing_cellar() where wine_id = (select w from ids)),
  '[{"by":"Alice","rating":4},{"by":"Bob","rating":5}]'::jsonb,
  'the cellar carries each member''s rating by name; Bob''s undone, later rating is left out');
select tests.act_as_postgres();
update public.reviews set created_at = now() - interval '1 hour' where wine_id = (select w from ids) and note = 'Lovely';
select tests.act_as((select b from ids));
select public.drink_bottle((select w from ids), 3, 'Fine');
select tests.act_as((select a from ids));
select is((select ratings from public.pairing_cellar() where wine_id = (select w from ids)),
  '[{"by":"Alice","rating":4},{"by":"Bob","rating":3}]'::jsonb, 'and only each member''s most recent one');
select tests.act_as_postgres();
insert into public.reviews (wine_id, member_id, note) values ((select w from ids), tests.create_member('Cara'), 'No score');
select tests.act_as((select a from ids));
select is((select jsonb_array_length(ratings) from public.pairing_cellar() where wine_id = (select w from ids)), 2,
  'a member whose review has no rating is left out');

-- ---------------------------------------------------------------- pairing_chat_open
select tests.act_as((select a from ids));
update ids set c = (public.pairing_chat_open()->>'id')::uuid;
select is((public.pairing_chat_open((select c from ids))::jsonb - 'id' - 'user_messages' - 'cellar' - 'others'),
  jsonb_build_object('history', '[]'::jsonb, 'member_id', (select a from ids), 'member', 'Alice'),
  'opening returns an empty history and the caller (reopening the chat just made)');
select is((public.pairing_chat_open((select c from ids))::jsonb->'others') ? 'Bob'
          and not (public.pairing_chat_open((select c from ids))::jsonb->'others') ? 'Alice', true, 'others lists the other members, not the caller');
select tests.act_as_postgres();
select is((select user_messages from public.pairing_chats where id = (select c from ids)), 0, 'a new chat has no messages');
select is((select cellar from public.pairing_chats where id = (select c from ids)), null, 'and no cellar yet');
select is((select chat_messages from public.label_reads where member_id = (select a from ids)), 4, 'each open counted one message today (four opens)');
select is((select user_messages from public.pairing_chats where id = (select c from ids)), 0, 'opening does not count user messages');
select is((select count(*)::int from public.pairing_chats where member_id = (select a from ids)), 1, 'reopening made no second chat');

-- ---------------------------------------------------------------- pairing_chat_save
select tests.act_as_postgres();
set local role service_role;
select lives_ok($$ select public.pairing_chat_save((select c from ids), (select a from ids), '{"v":1}'::jsonb, '[{"role":"user","content":"hi"}]'::json) $$,
  'the service role saves');
select tests.act_as_postgres();
select is((select cellar from public.pairing_chats where id = (select c from ids)), '{"v":1}'::jsonb, 'the cellar is stored');
select is((select history::text from public.pairing_chats where id = (select c from ids)), '[{"role":"user","content":"hi"}]', 'and the history');
select is((select user_messages from public.pairing_chats where id = (select c from ids)), 1, 'user_messages is 1');
set local role service_role;
select public.pairing_chat_save((select c from ids), (select a from ids), '{"v":2}'::jsonb, '[]'::json);
select tests.act_as_postgres();
select is((select cellar from public.pairing_chats where id = (select c from ids)), '{"v":1}'::jsonb, 'a second save keeps the first cellar');
select tests.act_as((select a from ids));
select throws_ok($$ select public.pairing_chat_save((select c from ids), (select a from ids), null, '[]'::json) $$,
  '42501', null, 'a member cannot save');
select tests.act_as_postgres();
set local role service_role;
select throws_ok($$ select public.pairing_chat_save((select c from ids), (select b from ids), null, '[]'::json) $$,
  'P0001', 'chat_not_found', 'another member''s id finds no chat');
select throws_ok($$ select public.pairing_chat_save(gen_random_uuid(), (select a from ids), null, '[]'::json) $$,
  'P0001', 'chat_not_found', 'an unknown chat is not found');
select throws_ok($$ select public.pairing_chat_save((select c from ids), (select a from ids), null, json_build_array(repeat('x', 400001))) $$,
  'P0001', 'chat_too_long', 'a history over 400000 bytes is refused');

-- ---------------------------------------------------------------- reopening, other members, expiry
select tests.act_as((select a from ids));
select is(public.pairing_chat_open((select c from ids))->>'history', '[]', 'opening by id returns the stored history');
select tests.act_as_postgres();
set local role service_role;
select public.pairing_chat_save((select c from ids), (select a from ids), null,
  '[{"role":"assistant","content":[{"type":"thinking","thinking":"x","signature":"s"},{"type":"text","text":"y"}]}]'::json);
select tests.act_as((select a from ids));
select is(public.pairing_chat_open((select c from ids))->>'history',
  '[{"role":"assistant","content":[{"type":"thinking","thinking":"x","signature":"s"},{"type":"text","text":"y"}]}]',
  'and the latest history, exactly as saved: the keys keep their order');
select tests.act_as_postgres();
select is((select history::text from public.pairing_chats where id = (select c from ids)),
  '[{"role":"assistant","content":[{"type":"thinking","thinking":"x","signature":"s"},{"type":"text","text":"y"}]}]',
  'it is stored as saved too');
select tests.act_as((select a from ids));
select is(public.pairing_chat_open((select c from ids))::jsonb->'cellar', '{"v":1}'::jsonb, 'and the cellar');

select tests.act_as((select b from ids));
update ids set c2 = (public.pairing_chat_open((select c from ids))->>'id')::uuid;
select isnt((select c2 from ids), (select c from ids), 'another member''s id gives a new chat');
select is((select public.pairing_chat_open((select c2 from ids))->>'history'), '[]', 'with an empty history');
select is(public.pairing_chat_open((select c2 from ids))->>'member', 'Bob', 'for the caller');

select tests.act_as_postgres();
update public.pairing_chats set updated_at = now() - interval '25 hours' where id = (select c from ids);
select tests.act_as((select a from ids));
update ids set c2 = (public.pairing_chat_open((select c from ids))->>'id')::uuid;
select isnt((select c2 from ids), (select c from ids), 'a chat idle for 25 hours is replaced by a new one');
select tests.act_as_postgres();
select is((select count(*)::int from public.pairing_chats where id = (select c from ids)), 0, 'and deleted');
insert into public.pairing_chats (member_id, updated_at) values ((select b from ids), now() - interval '25 hours');
update ids set c = (select id from public.pairing_chats where member_id = (select b from ids) and updated_at < now() - interval '24 hours');
select tests.act_as((select a from ids));
select public.pairing_chat_open((select c2 from ids));
select tests.act_as_postgres();
select is((select count(*)::int from public.pairing_chats where id = (select c from ids)), 0, 'opening a chat also deletes other members'' expired chats');

-- ---------------------------------------------------------------- limits
update public.pairing_chats set history = json_build_array(repeat('x', 300001)) where id = (select c2 from ids);
update ids set cnt = (select chat_messages from public.label_reads where member_id = (select a from ids));
select tests.act_as((select a from ids));
select throws_ok($$ select public.pairing_chat_open((select c2 from ids)) $$, 'P0001', 'chat_too_long',
  'a chat whose stored history is over 300000 bytes is too long, before the message is counted');
select tests.act_as_postgres();
select is((select chat_messages from public.label_reads where member_id = (select a from ids)), (select cnt from ids), 'and the day''s count is not incremented');
update public.pairing_chats set history = json_build_array(repeat('x', 299990)) where id = (select c2 from ids);
select tests.act_as((select a from ids));
select lives_ok($$ select public.pairing_chat_open((select c2 from ids)) $$, 'a stored history of 300000 bytes or less still opens');
select tests.act_as_postgres();
update public.pairing_chats set history = '[]' where id = (select c2 from ids);

update public.pairing_chats set user_messages = 20 where id = (select c2 from ids);
update ids set cnt = (select chat_messages from public.label_reads where member_id = (select a from ids));
select tests.act_as((select a from ids));
select throws_ok($$ select public.pairing_chat_open((select c2 from ids)) $$, 'P0001', 'chat_too_long', 'a chat with 20 user messages is too long');
select tests.act_as_postgres();
select is((select chat_messages from public.label_reads where member_id = (select a from ids)), (select cnt from ids), 'and the day''s count is not incremented');

update public.pairing_chats set user_messages = 0 where id = (select c2 from ids);
update public.label_reads set chat_messages = 60 where member_id = (select a from ids);
select tests.act_as((select a from ids));
select throws_ok($$ select public.pairing_chat_open() $$, 'P0001', 'chat_limit', 'the 61st message of the day raises chat_limit');
select tests.act_as_postgres();
select is((select chat_messages from public.label_reads where member_id = (select a from ids)), 60, 'the count stays 60');
select is((select count(*)::int from public.pairing_chats where member_id = (select a from ids)), 1, 'and no chat is created');

-- ---------------------------------------------------------------- access
select tests.act_as_anon();
select throws_ok($$ select public.pairing_chat_open() $$, '42501', null, 'anon cannot open a chat');
select tests.act_as_user((select n from ids));
select throws_ok($$ select public.pairing_chat_open() $$, 'P0001', 'not_a_member', 'a non-member cannot open a chat');
select throws_ok($$ select * from public.pairing_chats $$, '42501', null, 'the chat table is not readable by users');

select * from finish();
rollback;
