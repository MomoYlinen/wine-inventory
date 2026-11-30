begin;
\ir _helpers.psql
select plan(22);

create temp table ids (a uuid, c uuid, c4 uuid, cnt int);
grant select, update on ids to anon, authenticated, service_role;
insert into ids (a) values (tests.create_member('Alice'));

-- ---------------------------------------------------------------- signatures
select has_function('public', 'pairing_chat_open', array['uuid', 'boolean'], 'pairing_chat_open takes the photo flag');
select hasnt_function('public', 'pairing_chat_open', array['uuid'], 'and the old signature is gone');
select has_function('public', 'pairing_chat_save', array['uuid', 'uuid', 'jsonb', 'json', 'boolean'], 'pairing_chat_save takes the photo flag');
select hasnt_function('public', 'pairing_chat_save', array['uuid', 'uuid', 'jsonb', 'json'], 'and the old signature is gone');

-- ---------------------------------------------------------------- the counter
select tests.act_as((select a from ids));
update ids set c = (public.pairing_chat_open()->>'id')::uuid;
select tests.act_as_postgres();
select is((select photos from public.pairing_chats where id = (select c from ids)), 0::smallint, 'a new chat has no photos');
set local role service_role;
select public.pairing_chat_save((select c from ids), (select a from ids), null, '[]'::json, p_photo => true);
select tests.act_as_postgres();
select is((select photos from public.pairing_chats where id = (select c from ids)), 1::smallint, 'a save with a photo counts it');
set local role service_role;
select public.pairing_chat_save((select c from ids), (select a from ids), null, '[]'::json);
select tests.act_as_postgres();
select is((select photos from public.pairing_chats where id = (select c from ids)), 1::smallint, 'a save without a photo leaves the count');

-- ---------------------------------------------------------------- save cap (400000 + 700000 per photo, counting the new one)
update public.pairing_chats set photos = 0 where id = (select c from ids);
set local role service_role;
select lives_ok($$ select public.pairing_chat_save((select c from ids), (select a from ids), null,
  json_build_array(repeat('x', 1099996)), p_photo => true) $$, 'with a new photo, a history of exactly 1100000 bytes saves');
select tests.act_as_postgres();
update public.pairing_chats set photos = 0 where id = (select c from ids);
set local role service_role;
select throws_ok($$ select public.pairing_chat_save((select c from ids), (select a from ids), null,
  json_build_array(repeat('x', 1099997)), p_photo => true) $$, 'P0001', 'chat_too_long', 'with a new photo, 1100001 bytes is too long');
select throws_ok($$ select public.pairing_chat_save((select c from ids), (select a from ids), null,
  json_build_array(repeat('x', 399997))) $$, 'P0001', 'chat_too_long', 'without a photo and none stored, 400001 bytes is still too long');
select tests.act_as_postgres();
select is((select photos from public.pairing_chats where id = (select c from ids)), 0::smallint, 'a refused save does not count the photo');

-- ---------------------------------------------------------------- open cap (300000 + 700000 per stored photo)
update public.pairing_chats set photos = 1, user_messages = 0, history = json_build_array(repeat('x', 999996))
where id = (select c from ids);
select tests.act_as((select a from ids));
select lives_ok($$ select public.pairing_chat_open((select c from ids)) $$, 'with one photo, a stored history of exactly 1000000 bytes opens');
select tests.act_as_postgres();
update public.pairing_chats set history = json_build_array(repeat('x', 999997)) where id = (select c from ids);
select tests.act_as((select a from ids));
select throws_ok($$ select public.pairing_chat_open((select c from ids)) $$, 'P0001', 'chat_too_long',
  'with one photo, 1000001 bytes is too long');
select tests.act_as_postgres();
update public.pairing_chats set history = '[]' where id = (select c from ids);

-- ---------------------------------------------------------------- four photos
select tests.act_as((select a from ids));
update ids set c4 = (public.pairing_chat_open()->>'id')::uuid;
select tests.act_as_postgres();
set local role service_role;
select public.pairing_chat_save((select c4 from ids), (select a from ids), null, '[]'::json, p_photo => true)
from generate_series(1, 4);
select tests.act_as_postgres();
select is((select photos from public.pairing_chats where id = (select c4 from ids)), 4::smallint, 'four saves with a photo make four');
update ids set cnt = (select chat_messages from public.label_reads where member_id = (select a from ids));
select tests.act_as((select a from ids));
select throws_ok($$ select public.pairing_chat_open((select c4 from ids), true) $$, 'P0001', 'chat_too_long',
  'a fifth photo is refused at open');
select tests.act_as_postgres();
select is((select chat_messages from public.label_reads where member_id = (select a from ids)), (select cnt from ids),
  'and the refused open does not count a message for the day');
select tests.act_as((select a from ids));
select lives_ok($$ select public.pairing_chat_open((select c4 from ids)) $$, 'a text message still opens');
select lives_ok($$ select public.pairing_chat_open((select c4 from ids), false) $$, 'also with the flag false');
select tests.act_as_postgres();
set local role service_role;
select throws_ok($$ select public.pairing_chat_save((select c4 from ids), (select a from ids), null, '[]'::json, p_photo => true) $$,
  'P0001', 'chat_too_long', 'a fifth photo is refused at save');
select tests.act_as_postgres();
select is((select photos from public.pairing_chats where id = (select c4 from ids)), 4::smallint, 'and the count stays four');

-- ---------------------------------------------------------------- access
select tests.act_as((select a from ids));
select throws_ok($$ select public.pairing_chat_save((select c4 from ids), (select a from ids), null, '[]'::json, true) $$,
  '42501', null, 'a member cannot save');
select tests.act_as_anon();
select throws_ok($$ select public.pairing_chat_open(null, true) $$, '42501', null, 'anon cannot open a chat');

select * from finish();
rollback;
