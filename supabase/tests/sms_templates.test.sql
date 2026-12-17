-- P2-DM-19 SMS の定型文（pgTAP）。前提：pnpm db:reset 済み
begin;
select plan(12);

create or replace function pg_temp.login(p_email text) returns void language plpgsql as $$
declare aid uuid;
begin
  perform set_config('role', 'postgres', true);
  select id into aid from auth.users where email = p_email;
  perform set_config('request.jwt.claims', json_build_object('sub', aid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

select has_table('public', 'sms_templates', 'sms_templates がある');
select is((select relrowsecurity from pg_class where oid = 'public.sms_templates'::regclass), true, 'RLS が有効');

-- 最初の定型文（AB テストの A・B）が入っている
select pg_temp.login('caller01@example.test');
select is((select count(*)::int from sms_templates where purpose = 'dm' and body like '{姓}様、%'), 2, '架電担当も定型文を読める（最初の A・B）');

-- 架電担当は追加・変更・削除できない
select throws_ok($$ insert into sms_templates(label, body) values ('勝手に', '{姓}様') $$, '42501', null, '架電担当は追加できない');
update sms_templates set body = '書き換え' where label like 'A%';
select is((select count(*)::int from sms_templates where body = '書き換え'), 0, '架電担当は変更できない');
delete from sms_templates;
select is((select count(*)::int from sms_templates where purpose = 'dm'), 2, '架電担当は削除できない');

-- PM は追加・変更・削除できる
select pg_temp.login('pm@example.test');
select lives_ok($$ insert into sms_templates(label, body, sort_order) values ('C', '{姓}様、テスト', 30) $$, 'PM は追加できる');
update sms_templates set body = '{姓}様、変更' where label = 'C';
select is((select body from sms_templates where label = 'C'), '{姓}様、変更', 'PM は変更できる');
delete from sms_templates where label = 'C';
select is((select count(*)::int from sms_templates where label = 'C'), 0, 'PM は削除できる');

-- 空の本文・長すぎる本文は入れられない
select throws_ok($$ insert into sms_templates(label, body) values ('空', '  ') $$, '23514', null, '空の本文は保存できない');
-- 朝の自動配信・留守電の文面（P1-SCOUT-01）は管理者だけが変更できる
select throws_ok($$ insert into sms_templates(label, body, purpose) values ('勝手なスカウト', '{姓}様 {URL}', 'scout') $$, '42501', null, 'PM はスカウトの文面を追加できない');
update sms_templates set body = '書き換え' where purpose = 'voicemail';
select is((select count(*)::int from sms_templates where purpose = 'voicemail' and body = '書き換え'), 0, 'PM は留守電の文面を変更できない');

select * from finish();
rollback;
