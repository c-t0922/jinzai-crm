-- P2-DM-21 専用ページの URL を短くする（pgTAP）。前提：pnpm db:reset 済み
begin;
select plan(5);
create or replace function pg_temp.login(p_email text) returns void language plpgsql as $$
declare aid uuid;
begin
  perform set_config('role', 'postgres', true);
  select id into aid from auth.users where email = p_email;
  perform set_config('request.jwt.claims', json_build_object('sub', aid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
select pg_temp.login('admin@example.test');
create temp table t as select dm_campaign_create('短いURL', '', '{姓}様 ご案内', '{}'::jsonb, 50, 'sms') as cid;
grant select on t to authenticated;
select pg_temp.login('postgres');
reset role;
select is((select count(*)::int from dm_recipients where campaign_id = (select cid from t) and token !~ '^[A-Za-z0-9]{10}$'), 0, '新しい配信の鍵は英数字 10 文字');
select is((select count(distinct token)::int from dm_recipients where campaign_id = (select cid from t)), 50, '鍵は重ならない');
select ok(dm_reply_view((select token from dm_recipients where campaign_id = (select cid from t) limit 1)) is not null, '10 文字の鍵で専用ページが開ける');
-- 既に送った長いリンク（24 文字）もそのまま開ける
update dm_recipients set token = 'abcdefghijklmnopqrstuvwx' where id = (select id from dm_recipients where campaign_id = (select cid from t) order by id limit 1);
select ok(dm_reply_view('abcdefghijklmnopqrstuvwx') is not null, '24 文字の古い鍵も開ける');
select is(dm_reply_view('short'), null, '短すぎる鍵は受け付けない');
select * from finish();
rollback;
