-- P1-AUTH-07 最高顧問責任者（advisor）は閲覧のみ（pgTAP）。前提：pnpm db:reset 済み（advisor@example.test）
begin;
select plan(17);

create or replace function pg_temp.login(p_email text) returns void language plpgsql as $$
declare aid uuid;
begin
  perform set_config('role', 'postgres', true);
  select id into aid from auth.users where email = p_email;
  perform set_config('request.jwt.claims', json_build_object('sub', aid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

select set_config('role', 'postgres', true);
insert into dm_campaigns(id, name, channel, subject, body, status) values ('00000000-0000-0000-0000-0000000ad001', '顧問テスト', 'sms', 'SMS', '{姓}様', 'done');

select pg_temp.login('advisor@example.test');
select ok(public.has_role('advisor'::app_role), '最高顧問のロールを持つ');
select ok(public.has_role('executive'::app_role), '経営陣の閲覧権限を含む');
select ok(not is_manager() and not is_admin(), '管理者・PM ではない');

-- 見られるもの：DM 配信の集計・成約/売上
select ok(jsonb_array_length(dm_campaign_stats(null)) >= 1, 'DM 配信の一覧（集計）を見られる');
select lives_ok($$ select count(*) from revenues $$, '売上を見られる');

-- 見られないもの：個人が分かるデータ
select ok((select count(*) from contacts) > 0, 'お客様一覧（氏名など）は見られる');
select is((select count(*)::int from contact_phones), 0, '電話番号は見えない（DB で伏せる）');
select ok((select count(*) from call_results) > 0, '架電結果の履歴は見られる');
select throws_ok($$ select suppression_add((select id from contacts limit 1), 'other', 'x') $$, '42501', null, '架電禁止に登録できない');
update contacts set tags = '{顧問テスト}';
select set_config('role', 'postgres', true);
select is((select count(*)::int from contacts where tags = '{顧問テスト}'), 0, 'お客様の情報を書き換えられない');
select pg_temp.login('advisor@example.test');
select throws_ok($$ select dm_responders('00000000-0000-0000-0000-0000000ad001', 10) $$, '42501', null, 'DM に反応した人の一覧は見られない');

-- 変更できない
select throws_ok($$ select dm_campaign_set_status('00000000-0000-0000-0000-0000000ad001', 'paused') $$, '42501', null, '配信を止めたり再開できない');
select throws_ok($$ select sms_send_claim((select id from contacts limit 1), 'テスト', 'adv-test-1', array['d1']) $$, null, null, 'SMS を送れない');
update call_rules set value = '{"enforce": false}'::jsonb where key = 'calling_hours';
select throws_ok($$ update dm_campaigns set name = 'x' where id = '00000000-0000-0000-0000-0000000ad001' $$, '42501', null, '配信を直接書き換えられない');
select set_config('role', 'postgres', true);
select isnt((select value from call_rules where key = 'calling_hours'), '{"enforce": false}'::jsonb, '架電ルールを変更できない');

-- 他のロールは従来どおり
select pg_temp.login('caller01@example.test');
select throws_ok($$ select dm_campaign_stats(null) $$, '42501', null, '架電担当は DM 配信の一覧を見られない');
select pg_temp.login('exec@example.test');
select throws_ok($$ select dm_campaign_stats(null) $$, '42501', null, '経営陣は DM 配信の一覧を見られない（従来どおり）');

select * from finish();
rollback;
