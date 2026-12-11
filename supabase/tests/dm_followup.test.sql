-- P2-DM-25 DM に反応した人への追いかけ SMS（pgTAP）。前提：pnpm db:reset で架空データ投入済み
begin;
select plan(20);

create or replace function pg_temp.login(p_email text) returns void language plpgsql as $$
declare aid uuid;
begin
  perform set_config('role', 'postgres', true);
  select id into aid from auth.users where email = p_email;
  perform set_config('request.jwt.claims', json_build_object('sub', aid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

-- ---------- 準備：送れる人 7 人に元の DM を送ったことにし、反応を付ける ----------
update call_rules set value = value || '{"sender_name":"テスト","sender_address":"東京都","sender_contact":"03-0000-0000"}'::jsonb where key = 'dm_settings';
create temp table ppl as
  select row_number() over (order by c.id) as n, c.id from contacts c
  where c.deleted_at is null and c.consent_status = 'granted' and not c.is_suppressed and dm_name_ok(c.last_name)
    and dm_sms_phone(c.id) is not null
  order by c.id limit 7;
grant select on ppl to authenticated;
insert into dm_campaigns(id, name, channel, subject, body, status) values ('00000000-0000-0000-0000-0000000fa001', '元のDM', 'sms', 'SMS', '{姓}様', 'done');
insert into dm_recipients(campaign_id, contact_id, token, status, sent_at)
  select '00000000-0000-0000-0000-0000000fa001', id, 'fu-test-' || n, 'sent', now() - interval '2 days' from ppl;
-- 1: ページを見ただけ／2: 電話希望（未予約）／3: 予約済み／4: 返信／5: 配信停止／6: ページを見た＋電話でお話し済み／7: 反応なし
update dm_recipients r set opened_at = now() - interval '1 day' from ppl p where p.id = r.contact_id and p.n in (1, 2, 3, 6);
update dm_recipients r set response = 'call_wanted', responded_at = now() from ppl p where p.id = r.contact_id and p.n in (2, 3);
update dm_recipients r set booked_slot = now() + interval '1 day' from ppl p where p.id = r.contact_id and p.n = 3;
update dm_recipients r set response = 'replied', responded_at = now() from ppl p where p.id = r.contact_id and p.n = 4;
update dm_recipients r set response = 'opt_out', responded_at = now() from ppl p where p.id = r.contact_id and p.n = 5;
insert into call_logs(id, contact_id, user_id, started_at, status)
  select '00000000-0000-0000-0000-0000000fa0c1', (select id from ppl where n = 6), (select id from users limit 1), now() - interval '1 hour', 'completed';
insert into call_results(call_log_id, call_started_at, contact_id, user_id, result_code, is_connected)
  select '00000000-0000-0000-0000-0000000fa0c1', now() - interval '1 hour', (select id from ppl where n = 6), (select id from users limit 1),
         (select code from call_result_masters where is_connected limit 1), true;

select is(dm_followup_kind((select id from ppl where n = 1)), 'opened', '種類：ページを見ただけ');
select is(dm_followup_kind((select id from ppl where n = 2)), 'call_wanted', '種類：電話希望（未予約）');
select is(dm_followup_kind((select id from ppl where n = 3)), 'booked', '種類：予約済み');
select is(dm_followup_kind((select id from ppl where n = 5)), 'stopped', '種類：配信停止');
select is(dm_followup_kind((select id from ppl where n = 7)), null, '反応なしは対象外');

-- ---------- 架電担当は作れない ----------
select pg_temp.login('caller01@example.test');
select throws_ok($$ select dm_followup_preview('{}', array['opened']) $$, '42501', null, '架電担当は数えられない');
select throws_ok($$ select dm_followup_create('x', '{姓}様', '{}', array['opened']) $$, '42501', null, '架電担当は作れない');

-- ---------- PM：見ただけ＋電話希望、お話し済みを除く ----------
select pg_temp.login('pm@example.test');
select throws_ok($$ select dm_followup_preview('{}', array['bogus']) $$, '22023', null, '反応の種類が不正なら拒否');
create temp table pv as select dm_followup_preview('{}', array['opened', 'call_wanted'], true) as v;
select ok(((select v from pv)->>'eligible')::int >= 2, '見ただけ・電話希望の人が数えられる');
create temp table fc as select dm_followup_create('追いかけ', '{姓}様 先日はありがとうございました', '{}', array['opened', 'call_wanted'], true) as id;
reset role;

select is((select array_agg(p.n order by p.n) from dm_recipients r join ppl p on p.id = r.contact_id where r.campaign_id = (select id from fc)),
  array[1, 2]::bigint[], '見ただけ・電話希望の人だけ入る（予約済み・返信・停止・お話し済み・反応なしは入らない）');
select ok((select followup and status = 'ready' from dm_campaigns where id = (select id from fc)), '追いかけ配信として作られる');

-- 予約済みも選ぶと入る
select pg_temp.login('pm@example.test');
create temp table fc2 as select dm_followup_create('予約者へ', '{姓}様 ご予約ありがとうございます', '{}', array['booked'], false) as id;
reset role;
select is((select array_agg(p.n order by p.n) from dm_recipients r join ppl p on p.id = r.contact_id where r.campaign_id = (select id from fc2)),
  array[3]::bigint[], '予約済みを選ぶと予約した人だけ入る');

-- 送信待ちの人は、ほかの追いかけ配信に二重に入らない
select pg_temp.login('pm@example.test');
create temp table fc3 as select dm_followup_create('二重', '{姓}様', '{}', array['opened', 'call_wanted'], true) as id;
reset role;
select is((select count(*)::int from dm_recipients r join ppl p on p.id = r.contact_id where r.campaign_id = (select id from fc3)), 0, '送信待ちの人は別の追いかけに入らない');

-- ---------- 送信直前の再確認：作った後に予約した人は送らない。元の DM を 2 日前に送っていても送れる ----------
update dm_recipients r set booked_slot = now() + interval '2 day' from ppl p where p.id = r.contact_id and p.n = 2 and r.campaign_id = '00000000-0000-0000-0000-0000000fa001';
select pg_temp.login('pm@example.test');
select dm_claim_sms_batch((select id from fc), array['dev1'], 5, 5);
reset role;
select is((select status from dm_recipients r join ppl p on p.id = r.contact_id where r.campaign_id = (select id from fc) and p.n = 2), 'skipped', '作成後に予約した人は送らない');
select is((select error_code from dm_recipients r join ppl p on p.id = r.contact_id where r.campaign_id = (select id from fc) and p.n = 2), 'already_booked', '理由：予約済み');
select is((select status from dm_recipients r join ppl p on p.id = r.contact_id where r.campaign_id = (select id from fc) and p.n = 1), 'sending', '最近 DM を送った人でも追いかけは送れる');
select is((select count(*)::int from audit_logs where action = 'dm.followup_create' and target_id = (select id from fc)::text), 1, '監査ログに残る');

-- ---------- LP③：追いかけ配信は西島のイラスト入りのページが初期値。LP③ は配信詳細から選べる ----------
select is((select lp_variant::int from dm_campaigns where id = (select id from fc)), 3, '追いかけ配信の専用ページは LP③');
select is((select lp_variant::int from dm_campaigns where id = '00000000-0000-0000-0000-0000000fa001'), 1, '通常の DM は LP① のまま');
select pg_temp.login('pm@example.test');
select dm_campaign_set_lp_variant('00000000-0000-0000-0000-0000000fa001', 3);
reset role;
select is((select lp_variant::int from dm_campaigns where id = '00000000-0000-0000-0000-0000000fa001'), 3, '通常の DM でも LP③ を選べる');

select * from finish();
rollback;
