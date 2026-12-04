-- P2-DM-18 スカウトスケバン内で SMS の個別やり取り（pgTAP）。前提：pnpm db:reset で架空データ投入済み
begin;
select plan(35);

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

-- 準備：SMS の DM を 3 人に送る（端末 1・2）。上限は端末ごと 3 通
select pg_temp.login('admin@example.test');
select dm_settings_update('{"sender_name":"テスト社","sender_email":"","sender_address":"東京都千代田区1-1","sender_contact":"03-0000-0000","daily_limit":300,"resend_interval_days":30,"sms_daily_limit_per_device":3,"sms_interval_seconds":30}'::jsonb);
select pg_temp.logout();
-- 夜間でもテストできるよう、時間帯の制限だけ外す（本番は必ず有効）
update call_rules set value = value || '{"sms_hours_enforce":false}' where key = 'dm_settings';
select pg_temp.login('admin@example.test');
create temp table camp as select dm_campaign_create('やり取りテスト', '', '{姓}様 ご案内', '{}'::jsonb, 3, 'sms') as cid;
grant select on camp to authenticated, anon;
create temp table got as
  select x from jsonb_array_elements(dm_claim_sms_batch((select cid from camp), array['1','2'], 2)->'items') x;
grant select on got to authenticated, anon;
select dm_record_results((select jsonb_agg(jsonb_build_object('id', x->>'id', 'ok', true, 'provider', 'mock')) from got));
select dm_sms_webhook_set(encode(extensions.digest('testkey_abcdefghijklmnopqrstu', 'sha256'), 'hex'));
create temp table ppl as
  select (x->>'phone') as phone, (x->>'deviceKey') as dev, r.contact_id, row_number() over (order by r.contact_id) as n
  from got join dm_recipients r on r.id = (x->>'id')::uuid;
grant select on ppl to authenticated, anon;
select is((select count(*)::int from ppl), 3, '3 人に DM を送った');
select pg_temp.logout();

create temp table fresh as select c.id from contacts c where c.consent_status = 'granted' and not c.is_suppressed and c.deleted_at is null
  and dm_sms_phone(c.id) is not null and c.id not in (select contact_id from ppl) and not exists(select 1 from dm_recipients r where r.contact_id = c.id) limit 1;
grant select on fresh to authenticated;

-- ---------- 受信（Webhook・未ログイン） ----------
set local role anon;
select is(dm_sms_inbound('testkey_abcdefghijklmnopqrstu', (select phone from ppl where n = 1), 'どちら様ですか？', '2', 'ext-001'), 'replied', '雑談の返信は「返信あり」');
select is(dm_sms_inbound('testkey_abcdefghijklmnopqrstu', (select phone from ppl where n = 1), 'どちら様ですか？', '2', 'ext-001'), 'duplicate', '同じ受信通知が 2 回来ても 1 件だけ記録');
select is(dm_sms_inbound('testkey_abcdefghijklmnopqrstu', (select phone from ppl where n = 1), '求人の詳しい話を聞きたいです', '2', 'ext-002'), 'replied', '2 通目も記録');
select is(dm_sms_inbound('testkey_abcdefghijklmnopqrstu', (select phone from ppl where n = 2), '停止', '1', 'ext-003'), 'opt_out', '「停止」は配信停止');
select is(dm_sms_inbound('testkey_abcdefghijklmnopqrstu', '+819011112222', 'こんにちは', '1', 'ext-004'), 'unmatched', '登録のない番号も記録する');
select is(dm_sms_inbound('wrongkey_abcdefghijklmnopqrst', (select phone from ppl where n = 1), 'x', '1', 'ext-005'), 'unauthorized', '鍵が違えば記録しない');
select throws_ok('select count(*) from sms_messages', '42501', null, '匿名は会話を読めない');
reset role;

select is((select count(*)::int from sms_messages where contact_id = (select contact_id from ppl where n = 1) and direction = 'in'), 2, '返信は全部、会話として残る（最後の 1 通だけではない）');
select is((select phone_tail from sms_messages where external_id = 'ext-004'), '2222', '登録のない番号は末尾 4 桁だけ残す');
select ok((select phone_tail is null from sms_messages where external_id = 'ext-001'), 'お客様が分かる番号は末尾も残さない');

-- ---------- 一覧・会話・既読 ----------
select pg_temp.login('admin@example.test');
select ok(exists(select 1 from notifications n join users u on u.id = n.user_id where u.email = 'admin@example.test'
  and n.link = '/messages/' || (select contact_id from ppl where n = 1) and n.read_at is null), '返信が来たら管理者に通知');
select is((select count(*)::int from notifications n join users u on u.id = n.user_id where u.email = 'admin@example.test'
  and n.link = '/messages/' || (select contact_id from ppl where n = 1)), 1, '同じ会話の未読通知は増やさない');
select is((select (x->>'unread')::int from jsonb_array_elements(sms_threads()) x where x->>'contactId' = (select contact_id::text from ppl where n = 1)), 2, '一覧に未読 2 件');
select ok(jsonb_array_length(sms_threads(true)) >= 3, '未読のある会話だけに絞れる');
select is((select count(*)::int from jsonb_array_elements(sms_thread((select contact_id from ppl where n = 1))->'messages') x where x->>'kind' = 'dm'), 1, '会話に一斉 DM を送った記録も出る');
select is(sms_mark_read((select contact_id from ppl where n = 1)), 2, '開いたら既読');
select ok(not exists(select 1 from notifications n join users u on u.id = n.user_id where u.email = 'admin@example.test'
  and n.link = '/messages/' || (select contact_id from ppl where n = 1) and n.read_at is null), '会話の通知も既読');

-- ---------- 個別に送る ----------
create temp table s1 as select sms_send_claim((select contact_id from ppl where n = 1), 'ご返信ありがとうございます', 'idem-0001', array['1','2']) as j;
grant select on s1 to authenticated;
select is((select j->>'deviceKey' from s1), '2', '返事は、お客様が返信してきた端末から送る');
select is(sms_send_claim((select contact_id from ppl where n = 1), 'ご返信ありがとうございます', 'idem-0001', array['1','2'])->>'duplicate', 'true', '同じ送信を 2 回押しても 1 通だけ');
select ok(sms_send_result((select (j->>'id')::uuid from s1), true, 'gw-1', null), '送信結果を記録');
select is(sms_send_claim((select contact_id from ppl where n = 2), 'x', 'idem-0002', array['1','2'])->>'blocked', 'opted_out', '配信停止した人には送れない');
select is(sms_send_claim((select id from fresh), 'x', 'idem-0003', array['1','2'])->>'blocked',
  'never_contacted', 'DM を送ったことのない人には、ここからは送れない');
select is(sms_thread(p_message => (select id from sms_messages where external_id = 'ext-004'))->>'blockReason', 'unknown_number', '登録のない番号には返信できない');
-- 端末 2 は DM と個別で上限（3）に達する
select is((dm_sms_sent_today()->>'2')::int, (select count(*)::int from ppl where dev = '2') + 1, '個別に送った分も 1 日の送信数に数える');
select lives_ok($$select sms_send_claim((select contact_id from ppl where n = 1), '2通目', 'idem-0004', array['1','2'])$$, '上限までは送れる');
select is(sms_send_claim((select contact_id from ppl where n = 1), '3通目', 'idem-0005', array['1','2'])->>'blocked',
  'daily_limit', '端末ごとの 1 日の上限を超えて送らない');
select pg_temp.logout();

-- ---------- DM に反応した人（P2-DM-23） ----------
select pg_temp.logout();
create temp table tok3 as select r.token from dm_recipients r where r.contact_id = (select contact_id from ppl where n = 3) and r.campaign_id = (select cid from camp);
grant select on tok3 to anon;
set local role anon;
select ok(dm_mark_opened((select token from tok3)), '3 人目が専用ページを開く');
reset role;
select pg_temp.login('admin@example.test');
select is((select x->>'dmReaction' from jsonb_array_elements(sms_threads()) x where x->>'contactId' = (select contact_id::text from ppl where n = 3)), 'opened',
  'SMS のやり取りが無くても、DM に反応した人は一覧に並ぶ');
select is(sms_thread((select contact_id from ppl where n = 3))->>'blockReason', null, 'DM に反応した人には会話を始めて送れる');
select ok(not exists(select 1 from jsonb_array_elements(sms_threads()) x where x->>'contactId' = (select contact_id::text from ppl where n = 2) and x->>'lastBody' like '%まだSMS%'),
  '配信停止した人は「反応した人」として並べない');
select pg_temp.logout();

-- ---------- 権限 ----------
select pg_temp.login('caller01@example.test');
select throws_ok($$select sms_thread((select contact_id from ppl where n = 1))$$, '42501', null, '担当でない架電担当は会話を開けない');
select throws_ok($$select sms_send_claim((select contact_id from ppl where n = 1), 'x', 'idem-0006', array['1'])$$, '42501', null, '担当でない架電担当は送れない');
select is((select count(*)::int from sms_messages), 0, '架電担当は担当外の会話を読めない（RLS）');
select pg_temp.logout();
select pg_temp.login('caller01@example.test');
select throws_ok($$insert into sms_messages(phone_hash, direction, body, status) values ('x', 'out', 'x', 'sent')$$, '42501', null, '画面から直接は書き込めない');
select pg_temp.logout();

select * from finish();
rollback;
