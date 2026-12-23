begin;
\ir _helpers.psql
select plan(84);

-- Isolation sweep: Bea (household B) calls every public function with household A's ids. Nothing of A may come
-- back and none of A's rows may change. The last assertion lists every public function, so a new one fails this
-- file until it is swept here or declared an exception.
--
-- Household A: Aino and Aapo, a row of every kind. Household B: Bea and Bert.
-- w: both hold it (A 41, B 2). wx: only A has rows on it (A 41).
create temp table ids (aino uuid, aapo uuid, bea uuid, bert uuid, ha uuid, hb uuid, w uuid, wx uuid,
                       a_consume uuid, a_wish_open uuid, a_wish_removed uuid, a_tasting uuid, a_tasting_undone uuid,
                       a_chat uuid);
grant select on ids to authenticated, service_role;

insert into ids (ha, hb) values (tests.create_household('Ahola'), tests.create_household('Berg'));
update ids set aino = tests.create_member('Aino Ahola', ha), aapo = tests.create_member('Aapo Ahola', ha),
               bea = tests.create_member('Bea', hb), bert = tests.create_member('Bert', hb);

insert into public.wines (producer, name, vintage, color) values
  ('Jaettu', 'Yhteinen', 2019, 'red'),
  ('Avain', 'Vain A', 2017, 'white');
update ids set w = (select id from public.wines where producer = 'Jaettu'),
               wx = (select id from public.wines where producer = 'Avain');

-- Household A: every kind of row, with notes, prices and dates no B row has.
insert into public.events (wine_id, member_id, type, qty_delta, price, currency, store, occurred_at)
  select w, aino, 'purchase', 42, 777.77, 'EUR', 'a-secret-store', '2021-03-04T10:00:00Z' from ids;
insert into public.events (wine_id, member_id, type, qty_delta, note, occurred_at)
  select w, aapo, 'consume', -1, 'a-secret-event', '2021-03-04T20:00:00Z' from ids;
update ids set a_consume = (select id from public.events where member_id = ids.aapo);
insert into public.events (wine_id, member_id, type, qty_delta, occurred_at)
  select wx, aino, 'purchase', 41, '2021-03-04T10:00:00Z' from ids;
insert into public.reviews (wine_id, member_id, event_id, rating, note)
  select w, aapo, a_consume, 5, 'a-secret-review' from ids;
insert into public.reviews (wine_id, member_id, rating, note) select w, aino, 2, 'a-secret-review-2' from ids;
with x as (insert into public.wishes (wine_id, member_id, note) select w, aino, 'a-secret-wish' from ids
           returning id)
  update ids set a_wish_open = (select id from x);
with x as (insert into public.wishes (wine_id, member_id, note, closed_at, closed_by, closed_reason)
           select wx, aapo, 'a-secret-wish-2', now(), aapo, 'removed' from ids returning id)
  update ids set a_wish_removed = (select id from x);
with x as (insert into public.tastings (wine_id, member_id, note, drunk_at)
           select w, aino, 'a-secret-tasting', '2021-05-06T18:00:00Z' from ids returning id)
  update ids set a_tasting = (select id from x);
with x as (insert into public.tastings (wine_id, member_id, note, drunk_at, undone_at)
           select wx, aino, 'a-secret-tasting-2', '2021-05-06T18:00:00Z', now() from ids returning id)
  update ids set a_tasting_undone = (select id from x);
insert into public.photo_upload_tokens (token, wine_id, member_id, expires_at)
  select 'a-secret-token', w, aino, now() + interval '30 minutes' from ids;
insert into public.label_reads (member_id, day, count, photo_fetches, chat_messages)
  select aino, (now() at time zone 'utc')::date, 3, 2, 1 from ids;
with x as (insert into public.pairing_chats (member_id, cellar, history)
           select aino, '{"note": "a-secret-chat"}', '[{"text": "a-secret-chat"}]' from ids returning id)
  update ids set a_chat = (select id from x);
insert into public.wine_edits (wine_id, member_id, field, old_value, new_value)
  select w, aino, 'description', null, '"Kuvaus"' from ids;

-- Household B holds w too.
insert into public.events (wine_id, member_id, type, qty_delta) select w, bea, 'purchase', 2 from ids;

-- What must never come back to Bea: every id of A's rows, A's member names, notes, store, price and dates.
create table tests.marks (mark text primary key);
insert into tests.marks
  select ha::text from ids union select 'Ahola' union select '777.77' union select '2021-03-04'
  union select '2021-05-06' union select 'a-secret'
  union select id::text from public.members where household_id = (select ha from ids)
  union select id::text from public.events where household_id = (select ha from ids)
  union select id::text from public.reviews where household_id = (select ha from ids)
  union select id::text from public.wishes where household_id = (select ha from ids)
  union select id::text from public.tastings where household_id = (select ha from ids)
  union select id::text from public.pairing_chats where household_id = (select ha from ids);

-- A checksum of A's rows per table, and of the facts of the two wines A uses (add_bottles may not overwrite them).
create table tests.sums (phase text, tbl text, sum text);
create function tests.a_sums(p_phase text) returns void language plpgsql as $$
declare v_ha uuid := (select ha from ids); v_tbl text;
begin
  foreach v_tbl in array array['members', 'events', 'reviews', 'wishes', 'tastings', 'photo_upload_tokens',
                           'label_reads', 'pairing_chats'] loop
    execute format('insert into tests.sums select %L, %L, md5(string_agg(t::text, %L order by t::text))
                    from public.%I t where household_id = %L', p_phase, v_tbl, ',', v_tbl, v_ha);
  end loop;
  insert into tests.sums
    select p_phase, 'wine_edits', md5(string_agg(t::text, ',' order by t::text))
    from public.wine_edits t where private.member_household(member_id) = v_ha;
  insert into tests.sums
    select p_phase, 'wines', md5(string_agg(t::text, ',' order by t::text))
    from public.wines t where id in (select w from ids union select wx from ids);
end $$;
select tests.a_sums('before');

-- tests.call runs one function call as the current role and logs its result (as jsonb) or its error. A failed
-- call's own changes roll back with it.
create table tests.calls (n serial, label text, fn text, expect text, result jsonb, err text);
grant select, insert on tests.calls to authenticated, service_role;
grant usage on all sequences in schema tests to authenticated, service_role;
create function tests.call(p_label text, p_fn text, p_sql text, p_expect text default null) returns void
language plpgsql as $$
declare v jsonb;
begin
  execute format('select coalesce(jsonb_agg(to_jsonb(r)), %L) from (%s) r', '[]', p_sql) into v;
  insert into tests.calls (label, fn, expect, result) values (p_label, p_fn, p_expect, v);
exception when others then
  insert into tests.calls (label, fn, expect, err) values (p_label, p_fn, p_expect, sqlerrm);
end $$;
grant execute on function tests.call(text, text, text, text) to authenticated, service_role;

-- ---------------------------------------------------------------- Bea calls everything with A's ids
select tests.act_as((select bea from ids));

-- Writes (wx first while B has nothing of it)
select tests.call('A''s stock is not B''s to drink', 'drink_bottle',
  $$ select public.drink_bottle((select wx from ids)) $$, 'out_of_stock');
select tests.call('A''s stock does not cover B''s adjustment', 'adjust_stock',
  $$ select public.adjust_stock((select wx from ids), -1, 'b fix') $$, 'stock_would_go_negative');
select tests.call('a wish on the shared wine is B''s own', 'save_scan',
  $$ select public.save_scan('wish', (select w from ids), null, 'b wish') $$);
select tests.call('reusing the identity of A''s wine keeps its facts', 'add_bottles',
  $$ select public.add_bottles(1, null, '{"producer": "Avain", "name": "Vain A", "vintage": 2017,
                                          "color": "red"}', true) $$);
select tests.call('buying the shared wine closes only B''s wish', 'add_bottles',
  $$ select public.add_bottles(1, (select w from ids)) $$);
select tests.call('A''s stock still does not cover B''s adjustment', 'adjust_stock',
  $$ select public.adjust_stock((select wx from ids), -5, 'b fix') $$, 'stock_would_go_negative');
select tests.call('an adjustment of B''s own stock', 'adjust_stock',
  $$ select public.adjust_stock((select w from ids), -1, 'b fix') $$);
select tests.call('B drinks its own bottle', 'drink_bottle',
  $$ select public.drink_bottle((select w from ids)) $$);
select tests.call('a review of A''s event', 'review_wine',
  $$ select public.review_wine((select w from ids), 4, null, (select a_consume from ids)) $$, 'wine_not_found');
select tests.call('a review lands on B''s own drink', 'review_wine',
  $$ select public.review_wine((select w from ids), 3, 'b review') $$);
select tests.call('undo takes back Bea''s own last event', 'undo_last',
  $$ select public.undo_last() $$);
select tests.call('a tasting is B''s own', 'save_scan',
  $$ select public.save_scan('tasting', (select w from ids)) $$);
select tests.call('a wish found by A''s wine identity is B''s own', 'save_scan',
  $$ select public.save_scan('wish', null, '{"producer": "Avain", "name": "Vain A", "vintage": 2017,
                                             "color": "white"}') $$);
select tests.call('A''s open wish cannot be removed', 'remove_wish',
  $$ select public.remove_wish((select a_wish_open from ids)) $$, 'wish_not_found');
select tests.call('A''s removed wish cannot be reopened', 'reopen_wish',
  $$ select public.reopen_wish((select a_wish_removed from ids)) $$, 'wish_not_found');
select tests.call('A''s wish note cannot be set', 'set_wish_note',
  $$ select public.set_wish_note((select a_wish_open from ids), 'b note') $$, 'wish_not_found');
select tests.call('A''s tasting cannot be undone', 'undo_tasting',
  $$ select public.undo_tasting((select a_tasting from ids)) $$, 'tasting_not_found');
select tests.call('A''s undone tasting cannot be restored', 'restore_tasting',
  $$ select public.restore_tasting((select a_tasting_undone from ids)) $$, 'tasting_not_found');
select tests.call('a photo upload link is B''s own', 'create_photo_upload_token',
  $$ select public.create_photo_upload_token((select w from ids)) is not null as ok $$);
select tests.call('label reads count for Bea', 'count_label_read', $$ select public.count_label_read() $$);
select tests.call('photo fetches count for Bea', 'count_photo_fetch', $$ select public.count_photo_fetch() $$);
select tests.call('A''s chat id opens a new chat of Bea''s', 'pairing_chat_open',
  $$ select public.pairing_chat_open((select a_chat from ids)) $$);
select tests.call('only the edge function saves a chat', 'pairing_chat_save',
  $$ select public.pairing_chat_save((select a_chat from ids), (select aino from ids), null, '[]') $$,
  'permission denied for function pairing_chat_save');

-- Reads and lookups
select tests.call('scan of the shared wine', 'scan_match',
  $$ select public.scan_match('{"producer": "Jaettu", "name": "Yhteinen", "vintage": 2019}') $$);
select tests.call('scan of A''s wine', 'scan_match',
  $$ select public.scan_match('{"producer": "Avain", "name": "Vain A", "vintage": 2017}') $$);
select tests.call('search of the shared wine', 'find_wines', $$ select * from public.find_wines('Jaettu Yhteinen') $$);
select tests.call('search of A''s wine', 'find_wines', $$ select * from public.find_wines('Avain Vain A') $$);
select tests.call('the shared wine', 'get_wine', $$ select public.get_wine((select w from ids)) $$);
select tests.call('A''s wine', 'get_wine', $$ select public.get_wine((select wx from ids)) $$);
select tests.call('wine list', 'list_wines', $$ select * from public.list_wines(true) $$);
select tests.call('inventory', 'list_inventory', $$ select * from public.list_inventory() $$);
select tests.call('wish list', 'list_wishes', $$ select * from public.list_wishes() $$);
select tests.call('drunk list', 'list_drunk', $$ select * from public.list_drunk() $$);
select tests.call('pairing cellar', 'pairing_cellar', $$ select * from public.pairing_cellar() $$);
select tests.call('pairing details of both wines', 'pairing_wine_details',
  $$ select public.pairing_wine_details(array[(select w from ids), (select wx from ids)]) $$);

-- The edge function saves a chat for the member pairing_chat_open returned: Bea, never A's chat.
select tests.act_as_postgres();
set local role service_role;
select tests.call('A''s chat saved for Bea', 'pairing_chat_save',
  $$ select public.pairing_chat_save((select a_chat from ids), (select bea from ids), null, '[]') $$,
  'chat_not_found');

-- ---------------------------------------------------------------- assertions
select tests.act_as_postgres();
select tests.a_sums('after');

-- 36 calls: each has its expected outcome, and nothing of A (no mark, no stock figure of A's 41 bottles) in it.
select is(err, expect, fn || ': ' || label) from tests.calls order by n;
select is(nullif(concat_ws(', ',
            (select string_agg(m.mark, ', ' order by m.mark) from tests.marks m
             where strpos(coalesce(c.result::text, '') || coalesce(c.err, ''), m.mark) > 0),
            case when jsonb_path_exists(coalesce(c.result, '[]'), 'lax $.**.in_stock ? (@ >= 40)')
                 then 'A''s stock' end), ''),
          null, fn || ': nothing of A in "' || label || '"')
from tests.calls c order by n;

-- 10 tables: A's rows are unchanged.
select is(a.sum, b.sum, 'A''s ' || b.tbl || ' are unchanged') from tests.sums b
join tests.sums a on a.tbl = b.tbl and a.phase = 'after'
where b.phase = 'before' order by b.tbl;

select is((select count(*)::int from tests.calls), 36, 'every call was logged');

-- Every public function is swept above or is a declared exception: the catalog writes (update_wine, merge_wines,
-- set/clear/restore_label_photo) act on shared wines and are tested in their own files; consume_photo_upload_token
-- takes a secret token; health_ping reads nothing.
select set_eq(
  $$ select p.proname::text from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public'
       and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e') $$,
  $$ select fn from tests.calls
     union select unnest(array['health_ping', 'update_wine', 'set_label_photo', 'clear_label_photo',
                               'restore_label_photo', 'replace_label_photo', 'label_photo_version', 'merge_wines', 'consume_photo_upload_token']) $$,
  'every public function is in the isolation sweep or a declared exception');

select * from finish();
rollback;
