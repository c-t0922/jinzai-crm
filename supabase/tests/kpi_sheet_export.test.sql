-- P2-KPI-01 KPI のスプレッドシート書き出し（pgTAP）。前提：pnpm db:reset 済み
begin;
select plan(14);

create or replace function pg_temp.login(p_email text) returns void language plpgsql as $$
declare aid uuid;
begin
  perform set_config('role', 'postgres', true);
  select id into aid from auth.users where email = p_email;
  perform set_config('request.jwt.claims', json_build_object('sub', aid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
create or replace function pg_temp.anon() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  perform set_config('role', 'anon', true);
end $$;

-- 鍵の発行は管理者だけ
select pg_temp.login('pm@example.test');
select throws_ok($$ select kpi_sheet_key_set(repeat('a', 64)) $$, '42501', null, 'PM は合言葉を発行できない');
select pg_temp.login('caller01@example.test');
select throws_ok($$ select kpi_sheet_key_set(repeat('a', 64)) $$, '42501', null, '架電担当は合言葉を発行できない');

-- 未設定のときは誰の鍵でも断る
select pg_temp.anon();
select is(kpi_sheet_daily('test-key-0123456789abcdefghijklmnopqrstuv', current_date - 7, current_date - 1)->>'error', 'unauthorized', '未設定なら断る');

select pg_temp.login('admin@example.test');
select throws_ok($$ select kpi_sheet_key_set('not-a-hash') $$, '22023', null, 'ハッシュ以外は保存できない');
select lives_ok($$ select kpi_sheet_key_set(encode(extensions.digest('test-key-0123456789abcdefghijklmnopqrstuv', 'sha256'), 'hex')) $$, '管理者は合言葉を発行できる');

-- 匿名（Apps Script）：合言葉が合えば集計値を返す
select pg_temp.anon();
select is(kpi_sheet_daily('wrong-key-0123456789abcdefghijklmnopqrstu', current_date - 7, current_date - 1)->>'error', 'unauthorized', '合言葉が違えば断る');
select is(kpi_sheet_daily('test-key-0123456789abcdefghijklmnopqrstuv', current_date - 1, current_date + 1)->>'error', 'range', '未来の日付は断る');
select is(kpi_sheet_daily('test-key-0123456789abcdefghijklmnopqrstuv', current_date - 100, current_date - 1)->>'error', 'range', '93 日以上は断る');
select is(jsonb_array_length(kpi_sheet_daily('test-key-0123456789abcdefghijklmnopqrstuv', current_date - 92, current_date - 1)->'days'), 92, '92 日分を 1 日 1 行で返す');

-- 集計値が CRM の実データと一致する（架電数。比較用の件数を数えるため管理用ロールで）
select set_config('role', 'postgres', true);
select is(
  (select sum((d->>'calls')::int)::int from jsonb_array_elements(kpi_sheet_daily('test-key-0123456789abcdefghijklmnopqrstuv', current_date - 30, current_date - 1)->'days') d),
  (select count(*)::int from call_logs where status <> 'canceled'
     and started_at >= ((current_date - 30)::timestamp at time zone 'Asia/Tokyo') and started_at < (current_date::timestamp at time zone 'Asia/Tokyo')),
  '架電数は call_logs と一致');

-- 個人情報になりうる項目を含まない（返す項目を固定）
select is(
  (select array_agg(k::text order by k collate "C") from jsonb_object_keys(kpi_sheet_daily('test-key-0123456789abcdefghijklmnopqrstuv', current_date - 1, current_date - 1)->'days'->0) k),
  array['appointments','apptDone','apptScheduled','calls','connects','date','dmOpened','dmOptOut','dmPositive','dmSent','interviews','offersAccepted','revenueConfirmed','smsReceived','talkMinutes','uniqueContacts']::text[],
  '日ごとの項目は件数・金額だけ');

-- 最終取得日時が記録される
select pg_temp.login('admin@example.test');
select isnt((select value->>'last_fetched_at' from call_rules where key = 'kpi_sheet_export'), null, '最終取得日時を記録');

-- 停止すると使えなくなる
select lives_ok($$ select kpi_sheet_key_clear() $$, '管理者は停止できる');
select pg_temp.anon();
select is(kpi_sheet_daily('test-key-0123456789abcdefghijklmnopqrstuv', current_date - 7, current_date - 1)->>'error', 'unauthorized', '停止後は断る');

select * from finish();
rollback;
