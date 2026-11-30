begin;
\ir _helpers.psql
select plan(6);

create temp table ids (a uuid, n uuid);
grant select on ids to anon, authenticated;
insert into ids (a, n) values (tests.create_member('Alice'), tests.create_non_member());
select tests.act_as((select a from ids));

select is(public.count_label_read(), 1, 'first read of the day returns 1');

select tests.act_as_postgres();
update public.label_reads set count = 60 where member_id = (select a from ids);
select tests.act_as((select a from ids));
select throws_ok($$ select public.count_label_read() $$, 'P0001', 'read_limit', 'the 61st read raises read_limit');
select tests.act_as_postgres();
select is((select count from public.label_reads where member_id = (select a from ids)), 60, 'the count stays 60');

select tests.act_as_anon();
select throws_ok($$ select public.count_label_read() $$, '42501', null, 'anon cannot call count_label_read');
select tests.act_as_user((select n from ids));
select throws_ok($$ select public.count_label_read() $$, 'P0001', 'not_a_member', 'a non-member gets not_a_member');
select tests.act_as((select a from ids));
select throws_ok($$ select * from public.label_reads $$, '42501', null, 'a member cannot select from label_reads');

select * from finish();
rollback;
