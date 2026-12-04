-- P1-CALL-10 架電センターを全員共通にする（pgTAP）。前提：pnpm db:reset で架空データ投入済み
begin;
select plan(9);

create or replace function pg_temp.login(p_email text) returns void language plpgsql as $$
declare aid uuid;
begin
  perform set_config('role', 'postgres', true);
  select id into aid from auth.users where email = p_email;
  perform set_config('request.jwt.claims', json_build_object('sub', aid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create or replace function pg_temp.logout() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end $$;

-- 準備：caller02 の担当で、すぐ架電できる顧客を 1 人用意する（caller01 の担当ではない）
create temp table other as
  select c.id from contacts c
  join assignments a on a.contact_id = c.id and a.released_at is null and a.call_list_id is null
  join users u on u.id = a.user_id
  where u.email = 'caller02@example.test' and c.callable and c.queue_state in ('new','recall') and c.deleted_at is null
  limit 1;
insert into other
  select c.id from contacts c
  where not exists (select 1 from other) and c.callable and c.queue_state = 'new' and c.deleted_at is null
    and not exists(select 1 from assignments a where a.contact_id = c.id and a.released_at is null)
  limit 1;
insert into assignments(contact_id, user_id, reason)
  select o.id, (select id from users where email = 'caller02@example.test'), 'test'
  from other o where not exists(select 1 from assignments a where a.contact_id = o.id and a.released_at is null);
update contacts set next_call_at = null, recall_block_until = null where id in (select id from other);
grant select on other to authenticated;
-- DM で専用ページを開いた人（担当なし）
create temp table dmr as
  select c.id from contacts c
  where c.callable and c.queue_state = 'new' and c.deleted_at is null
    and not exists(select 1 from assignments a where a.contact_id = c.id and a.released_at is null)
    and c.id not in (select id from other)
  limit 1;
grant select on dmr to authenticated;
insert into dm_campaigns(id, name, subject, body, filter_definition, channel, status)
  values ('00000000-0000-0000-0000-00000000dd01', '共通テスト', '共通テスト', '{姓}様', '{}'::jsonb, 'sms', 'done');
insert into dm_recipients(campaign_id, contact_id, token, status, sent_at, opened_at)
  select '00000000-0000-0000-0000-00000000dd01', id, 'sharedqtest01', 'sent', now(), now() from dmr;

-- 既定（担当制）：他の人の担当・担当なしの DM 反応者は出ない
select is(cc_shared_queue(), false, '既定は担当制');
select pg_temp.login('caller01@example.test');
select ok(not exists(select 1 from jsonb_array_elements(cc_queue('all', 5000)->'items') x where (x->>'id')::uuid in (select id from other)), '担当制：他の人の担当は一覧に出ない');
select throws_ok($$select cc_open((select id from other))$$, '42501', null, '担当制：他の人の担当は開けない');
select pg_temp.logout();

-- 共通モード
update call_rules set value = 'true'::jsonb where key = 'shared_queue';
select is(cc_shared_queue(), true, '共通モードに切り替えた');
select pg_temp.login('caller01@example.test');
select ok(exists(select 1 from jsonb_array_elements(cc_queue('all', 5000)->'items') x where (x->>'id')::uuid in (select id from other)), '共通：他の人の担当も一覧に出る');
select ok(exists(select 1 from jsonb_array_elements(cc_queue('all', 5000)->'items') x where (x->>'id')::uuid in (select id from dmr)), '共通：担当なしの DM 反応者も一覧に出る');
select ok((cc_open((select id from other))->'contact') is not null, '共通：他の人の担当も開ける');
select pg_temp.logout();
-- caller01 が開いている間は、caller02 から見ると「対応中」で、次の顧客にも出ない
select pg_temp.login('caller02@example.test');
select ok(exists(select 1 from jsonb_array_elements(cc_queue('all', 5000)->'items') x where (x->>'id')::uuid in (select id from other) and (x->>'lockedByOther')::boolean), '共通：他の人が開いている顧客は「対応中」');
select is((select count(*)::int from assignments a where a.contact_id in (select id from other) and a.released_at is null
           and a.user_id = (select id from users where email = 'caller02@example.test')), 1, '共通にしても担当の記録は変わらない');
select pg_temp.logout();

select * from finish();
rollback;
