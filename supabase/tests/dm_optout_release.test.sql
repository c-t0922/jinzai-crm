-- P2-DM-24 配信停止の解除（pgTAP）。前提：pnpm db:reset で架空データ投入済み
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

-- ---------- 返信の判定（はっきり停止を求めたときだけ配信停止） ----------
select is(dm_classify_sms_reply('配信停止してください'), 'opt_out', '「配信停止」は停止');
select is(dm_classify_sms_reply('STOP'), 'opt_out', '「STOP」は停止');
select is(dm_classify_sms_reply('もう送らないでください'), 'opt_out', '「送らないで」は停止');
select is(dm_classify_sms_reply('結構です。'), 'opt_out', '「結構です」だけの返信は停止');
select is(dm_classify_sms_reply('不要です'), 'opt_out', '「不要です」だけの返信は停止');
select is(dm_classify_sms_reply('今の会社をやめたいと思っています'), 'replied', '「会社をやめたい」は停止にしない');
select is(dm_classify_sms_reply('結構興味あります。詳しく聞きたいです'), 'replied', '「結構興味あります」は停止にしない');
select is(dm_classify_sms_reply('配信ありがとうございます'), 'replied', '「配信ありがとう」は停止にしない');
select is(dm_classify_sms_reply('はい、お願いします'), 'call_wanted', '「はい」は電話希望のまま');

-- ---------- 準備：配信停止の人を 1 人作る ----------
create temp table tgt as
  select c.id from contacts c where c.deleted_at is null and c.consent_status = 'granted' and not c.is_suppressed
    and exists(select 1 from contact_phones p where p.contact_id = c.id) limit 1;
grant select on tgt to authenticated;
select dm_optout_contact((select id from tgt), 'sms_reply');
select ok((select count(*) from dm_optouts where contact_id = (select id from tgt)) > 0, '準備：配信停止になっている');

-- ---------- 架電担当は解除できない ----------
select pg_temp.login('caller01@example.test');
select throws_ok($$ select dm_optout_release((select id from tgt), '誤判定') $$, '42501', null, '架電担当は解除できない');
select throws_ok($$ delete from dm_optouts $$, '42501', null, '架電担当は配信停止の行を直接消せない');

-- ---------- PM は解除できる ----------
select pg_temp.login('pm@example.test');
select throws_ok($$ select dm_optout_release((select id from tgt), '  ') $$, '22023', null, '理由が空なら解除しない');
select ok(dm_optout_release((select id from tgt), '本人は停止していない（誤判定）') > 0, 'PM は解除できる');
reset role;

select is((select count(*)::int from dm_optouts o where o.contact_id = (select id from tgt)
  or o.phone_hash in (select p.phone_hash from contact_phones p where p.contact_id = (select id from tgt))), 0, '電話番号・メールの停止がすべて外れた');
select ok((select count(*) from dm_optout_releases where contact_id = (select id from tgt) and reason like '本人は停止していない%' and released_by is not null and opted_out_at is not null) > 0,
  '解除の履歴（元の停止日時・解除した人・理由）が残る');
select is((select count(*)::int from audit_logs where action = 'dm.optout_release' and target_id = (select id from tgt)::text), 1, '監査ログに残る');

select * from finish();
rollback;
