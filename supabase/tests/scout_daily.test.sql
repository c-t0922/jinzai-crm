-- P1-SCOUT-01〜08 朝のスカウトSMSの自動配信・本日の架電・留守電SMS・返信の分類（pgTAP）。
-- 前提：pnpm db:reset で架空データ投入済み。実際の送信はしない（関数だけを確かめる）
begin;
select plan(40);

create or replace function pg_temp.login(p_email text) returns void language plpgsql as $$
declare aid uuid;
begin
  perform set_config('role', 'postgres', true);
  select id into aid from auth.users where email = p_email;
  perform set_config('request.jwt.claims', json_build_object('sub', aid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create or replace function pg_temp.as_postgres() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end $$;

-- ---------- 準備 ----------
update call_rules set value = value || '{"sender_name":"テスト","sender_address":"東京都","sender_contact":"03-0000-0000","sms_daily_limit_per_device":100,"sms_hours_enforce":false}'::jsonb where key = 'dm_settings';
update call_rules set value = value || '{"enabled":true,"paused":false,"emergency_stop":false,"daily_count":20,"reserve_per_device":10,"filter":null,"overrides":[]}'::jsonb where key = 'scout_settings';
-- 別の日の配信と混ざらないように、テストは遠い未来の日付で行う
create temp table r1 as select scout_run_ensure('2099-03-02', true) as j;
create temp table run as select (j->>'id')::uuid as id, (j->>'campaign_id')::uuid as cid from r1;
grant select on run, r1 to authenticated;

-- ---------- 対象の抽出 ----------
select is((select (j->>'planned')::int from r1), 20, '抽出：設定の件数（20）だけ対象を確定する');
select is((select status from scout_runs where id = (select id from run)), 'sending', '抽出：配信中の状態で作られる');
select ok((select test_mode from scout_runs where id = (select id from run)), 'テストモードの配信として記録される');
select is((select count(*)::int from dm_recipients r join contacts c on c.id = r.contact_id
           where r.campaign_id = (select cid from run) and (c.consent_status <> 'granted' or c.is_suppressed)), 0,
          '抽出：利用許諾が無い人・架電禁止の人は入らない');
select is((select count(*)::int - count(distinct r.contact_id)::int from dm_recipients r where r.campaign_id = (select cid from run)), 0,
          '抽出：同じ人は 1 回だけ');
select is((select count(*)::int from (select dm_sms_phone(r.contact_id) ph from dm_recipients r where r.campaign_id = (select cid from run)
           group by 1 having count(*) > 1) x), 0, '抽出：同じ電話番号には 1 通だけ');
select is((select (scout_run_ensure('2099-03-02', true)->>'id')::uuid), (select id from run), '同じ日にもう一度呼んでも配信は 1 つ（二重配信しない）');
select is((select count(*)::int from scout_runs where run_date = '2099-03-02'), 1, '配信の記録は 1 日 1 つ');

-- ---------- 送信（端末 1 台・上限 100 − 残す 10 ＝ 90） ----------
create temp table c1 as select scout_claim((select id from run), array['1'], 5) as j;
grant select on c1 to authenticated;
select is((select jsonb_array_length(j->'items')::int from c1), 5, '送信：1 回に指定した件数だけ取り出す');
select ok((select bool_and(x ? 'body' and x->>'phone' ~ '^\+81') from c1, jsonb_array_elements(j->'items') x), '送信：文面と携帯番号が付く');
select is((select count(*)::int from dm_recipients where campaign_id = (select cid from run) and status = 'sending'), 5, '取り出した人は送信中になる（他の処理と重複しない）');
select is(scout_record_results((select jsonb_agg(jsonb_build_object('id', x->>'id', 'ok', n <> 5, 'provider', 'mock', 'errorCode', case when n = 5 then 'http_500' end))
          from c1, jsonb_array_elements(j->'items') with ordinality as e(x, n))), 5, '送信結果を記録する');
select is((select count(*)::int from scout_call_items where run_id = (select id from run)), 4, '送れた 4 人だけが本日の架電リストに入る（失敗は入らない）');
select is(scout_record_results((select jsonb_agg(jsonb_build_object('id', x->>'id', 'ok', true, 'provider', 'mock')) from c1, jsonb_array_elements(j->'items') x)), 0,
          '同じ結果をもう一度送っても二重に記録しない');

-- 緊急停止中は取り出さない
update call_rules set value = value || '{"emergency_stop":true}'::jsonb where key = 'scout_settings';
select is((select scout_claim((select id from run), array['1'], 5)->>'reason'), 'emergency_stop', '緊急停止中は 1 通も送らない');
update call_rules set value = value || '{"emergency_stop":false}'::jsonb where key = 'scout_settings';
-- 配信停止した人は送る直前に外す
create temp table q1 as select r.id, r.contact_id from dm_recipients r where r.campaign_id = (select cid from run) and r.status = 'queued' order by r.created_at, r.id limit 1;
select dm_optout_contact((select contact_id from q1), 'manual');
select scout_claim((select id from run), array['1'], 20);
select is((select status from dm_recipients where id = (select id from q1)), 'skipped', '送る直前に配信停止になった人には送らない');
select is((select scout_contact_block((select contact_id from q1))), 'opted_out', '配信停止の人は自動の SMS の対象外');

-- ---------- 権限 ----------
select pg_temp.login('caller01@example.test');
select throws_ok($$select scout_run_ensure('2099-03-03', true)$$, null, null, '架電担当は配信を作れない（ジョブ専用）');
select throws_ok($$select scout_claim((select id from run), array['1'], 1)$$, null, null, '架電担当は送信を取り出せない（ジョブ専用）');
select throws_ok($$select scout_settings_update('{}'::jsonb)$$, null, null, '架電担当は設定を変えられない');
select ok((scout_today('today', '2099-03-02')->'kpi') is not null, '架電担当は本日の架電を見られる');
select is((select count(*)::int from jsonb_array_elements(scout_today('today', '2099-03-02')->'items') x where x->>'phone' ~ '[0-9]{4}-[0-9]{4}$'), 0,
          '一覧の電話番号は伏せ字（架電中以外は見せない）');
select pg_temp.login('pm@example.test');
select throws_ok($$select scout_settings_update('{"enabled":true}'::jsonb)$$, null, null, 'PM は設定を変えられない（管理者だけ）');
select lives_ok($$select scout_set_flag('emergency_stop', true)$$, 'PM は緊急停止できる');
select throws_ok($$select scout_set_flag('emergency_stop', false)$$, null, null, 'PM は緊急停止を解除できない');
select pg_temp.login('admin@example.test');
select lives_ok($$select scout_set_flag('emergency_stop', false)$$, '管理者は緊急停止を解除できる');
select pg_temp.as_postgres();
select is((select count(*)::int from audit_logs where action = 'scout.emergency_stop' and occurred_at >= now() - interval '1 minute'), 2, '緊急停止・解除は監査ログに残る');
select pg_temp.as_postgres();

-- ---------- 留守電SMS（1 人 1 日 1 回・実際の架電が必要） ----------
create temp table vm as select i.contact_id, (select id from users where email = 'caller01@example.test') uid from scout_call_items i where i.run_id = (select id from run) limit 1;
insert into call_logs(id, contact_id, user_id, started_at, status) select '00000000-0000-0000-0000-00000005c0a1', contact_id, uid, now(), 'completed' from vm;
insert into call_results(call_log_id, call_started_at, contact_id, user_id, result_code, is_connected)
  select '00000000-0000-0000-0000-00000005c0a1', now(), contact_id, uid, 'voicemail', false from vm;
grant select on vm to authenticated;
select pg_temp.login('caller01@example.test');
select ok((vm_sms_claim((select contact_id from vm), '00000000-0000-0000-0000-00000005c0a1', '本文', 'vm-test-1', array['1'])->>'id') is not null, '留守電の結果で SMS を 1 通送れる');
select is((vm_sms_claim((select contact_id from vm), '00000000-0000-0000-0000-00000005c0a1', '本文', 'vm-test-2', array['1'])->>'blocked'), 'already_today', '同じ日の 2 通目は送らない');
select is((vm_sms_claim((select contact_id from vm), '00000000-0000-0000-0000-00000005c0a9', '本文', 'vm-test-3', array['1'])->>'blocked'), 'no_call', '架電の記録が無いと送らない');
select pg_temp.as_postgres();
select is((select call_count from scout_call_items where contact_id = (select contact_id from vm) and run_id = (select id from run)), 1, '架電すると本日の架電の回数が増える');

-- ---------- 返信の分類 ----------
select is(scout_classify_reply('１'), 'interview_wanted', '「１」→ キャリア面談希望');
select is(scout_classify_reply('②'), 'diagnosis_wanted', '「②」→ 市場価値診断希望');
select is(scout_classify_reply('3番です'), 'not_interested', '「3番です」→ 興味なし');
select is(scout_classify_reply('1と2'), 'review', '番号が 2 つ → 要確認');
select is(scout_classify_reply('面談は希望しません'), 'review', '否定の文を面談希望にしない（要確認）');
select is(scout_classify_reply('停止'), 'opt_out', '「停止」→ 配信停止');

-- 受信（返信の受け取り鍵を登録して、送った人の番号から ① と ③ が届いたことにする）
select pg_temp.login('admin@example.test');
select dm_sms_webhook_set(encode(extensions.digest('scout-test-key-123456', 'sha256'), 'hex'));
select pg_temp.as_postgres();
create temp table sent2 as select i.contact_id, dm_sms_phone(i.contact_id) ph from scout_call_items i where i.run_id = (select id from run) order by i.contact_id offset 1 limit 2;
select dm_sms_inbound('scout-test-key-123456', (select ph from sent2 order by contact_id limit 1), '１', '1', 'scout-test-in-1');
select dm_sms_inbound('scout-test-key-123456', (select ph from sent2 order by contact_id offset 1 limit 1), '3', '1', 'scout-test-in-2');
select is((select interest from contact_talent_status where contact_id = (select contact_id from sent2 order by contact_id limit 1)), 'interview_wanted', '①の返信で面談希望になる');
select ok(exists(select 1 from notifications where kind = 'scout_reply' and link = '/messages/' || (select contact_id from sent2 order by contact_id limit 1)::text), '①の返信で通知が届く');
select is((select status from scout_call_items where run_id = (select id from run) and contact_id = (select contact_id from sent2 order by contact_id offset 1 limit 1)), 'excluded', '③の返信で人材の架電リストから外れる');

select * from finish();
rollback;
