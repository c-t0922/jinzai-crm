-- P2-DM-20 1 つの配信の中で文面を A・B のパターンに分けて送る（pgTAP）。前提：pnpm db:reset 済み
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

select pg_temp.login('admin@example.test');
select dm_settings_update('{"sender_name":"テスト社","sender_email":"","sender_address":"東京都千代田区1-1","sender_contact":"03-0000-0000","daily_limit":300,"resend_interval_days":30,"sms_daily_limit_per_device":50,"sms_interval_seconds":30}'::jsonb);
create temp table t as select
  (select id from sms_templates where label like 'A（LP①）%') as a,
  (select id from sms_templates where label like 'B（LP②）%') as b,
  dm_campaign_create('パターンテスト', '', '{姓}様 配信の本文', '{}'::jsonb, 10, 'sms') as cid;
grant select on t to authenticated;

-- A・B を選んで 2 台×2 通＝4 人に送る → 2 人ずつ
create temp table got as
  select x from jsonb_array_elements(dm_claim_sms_batch((select cid from t), array['1','2'], 2, null, array[(select a from t), (select b from t)])->'items') x;
grant select on got to authenticated;
select is((select count(*)::int from got), 4, '4 人を取り出した');
select is((select count(*)::int from got where x->>'body' like '{姓}様、年収はまだ%'), 2, 'A の文面が 2 人');
select is((select count(*)::int from got where x->>'body' like '{姓}様、今の仕事%'), 2, 'B の文面が 2 人');
select is((select count(*)::int from dm_recipients r join got on r.id = (x->>'id')::uuid where r.pattern_label like 'A%' and r.lp_variant = 1), 2, 'A の人は専用ページ LP①');
select is((select count(*)::int from dm_recipients r join got on r.id = (x->>'id')::uuid where r.pattern_label like 'B%' and r.lp_variant = 2), 2, 'B の人は専用ページ LP②');
select dm_record_results((select jsonb_agg(jsonb_build_object('id', x->>'id', 'ok', true, 'provider', 'mock')) from got));

-- 専用ページはパターンのデザインを返す（配信の設定は LP①）
select is((dm_reply_view((select r.token from dm_recipients r join got on r.id = (x->>'id')::uuid where r.pattern_label like 'B%' limit 1))->>'variant')::int, 2, 'B の人の専用ページは LP②');

-- パターンを選ばなければ配信の本文（パターンなし）
create temp table got2 as select x from jsonb_array_elements(dm_claim_sms_batch((select cid from t), array['1'], 1)->'items') x;
grant select on got2 to authenticated;
select ok((select x->>'body' is null from got2), 'パターンなしは配信の本文で送る');
select dm_record_results((select jsonb_agg(jsonb_build_object('id', x->>'id', 'ok', true, 'provider', 'mock')) from got2));

-- パターン別の反応
select is(jsonb_array_length(dm_campaign_pattern_stats((select cid from t))), 3, 'パターン別の集計は 3 行（配信の本文・A・B）');

-- 架電担当はパターン別の集計を見られない
select pg_temp.login('caller01@example.test');
select throws_ok($$ select dm_campaign_pattern_stats((select cid from t)) $$, '42501', null, '架電担当は集計を見られない');

select * from finish();
rollback;
