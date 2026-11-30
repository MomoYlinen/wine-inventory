begin;
\ir _helpers.psql
select plan(9);

create temp table ids (a uuid, w uuid, tok text, tok2 text);
grant select, update on ids to anon, authenticated, service_role;
insert into ids (a) values (tests.create_member('Alice'));
insert into public.wines (producer, color) values ('Photo Wine', 'red');
update ids set w = (select id from public.wines where producer = 'Photo Wine');

select tests.act_as((select a from ids));
update ids set tok = public.create_photo_upload_token((select w from ids)),
               tok2 = public.create_photo_upload_token((select w from ids));
select isnt((select tok from ids), null, 'member gets an upload token');
select throws_ok($$ select * from public.consume_photo_upload_token((select tok from ids)) $$,
  '42501', null, 'members cannot consume tokens directly');

select tests.act_as_postgres();
set local role service_role;
select is((select wine_id from public.consume_photo_upload_token((select tok from ids))), (select w from ids),
  'service role consumes token → wine id');
select tests.act_as_postgres();
select is((select member_id from public.photo_upload_tokens where token = (select tok from ids)), (select a from ids),
  'token belongs to the member');
set local role service_role;
select throws_ok($$ select * from public.consume_photo_upload_token((select tok from ids)) $$,
  'P0001', 'invalid_token', 'a token works only once');
select tests.act_as_postgres();
update public.photo_upload_tokens set expires_at = now() - interval '1 minute' where token = (select tok2 from ids);
set local role service_role;
select throws_ok($$ select * from public.consume_photo_upload_token((select tok2 from ids)) $$,
  'P0001', 'invalid_token', 'an expired token is refused');
select public.set_label_photo((select w from ids), 'labels/x.jpg', (select a from ids));
select tests.act_as_postgres();
select is((select count(*)::int from public.wine_edits where wine_id = (select w from ids) and field = 'label_photo_path'),
  1, 'setting the photo is logged');

select tests.act_as_anon();
select throws_ok($$ select public.create_photo_upload_token((select w from ids)) $$, '42501', null,
  'anon cannot create tokens');
select isnt(public.health_ping(), null, 'anon health ping works');

select * from finish();
rollback;
