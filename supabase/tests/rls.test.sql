-- RLS・権限の検証（pgTAP）。前提：pnpm db:reset で架空データ投入済み
begin;
select plan(159);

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

-- 準備：caller01 の担当顧客・caller02 の担当顧客を1件ずつ
create temp table t as
select (select a.contact_id from assignments a join users u on u.id = a.user_id where u.email = 'caller01@example.test' and a.released_at is null limit 1) as c1,
       (select a.contact_id from assignments a join users u on u.id = a.user_id where u.email = 'caller02@example.test' and a.released_at is null limit 1) as c2,
       (select id from users where email = 'caller02@example.test') as u2;
grant select on t to authenticated;

-- ---------- 匿名 ----------
select pg_temp.logout();
set local role anon;
select throws_ok('select count(*) from contacts', '42501', null, '匿名は顧客テーブルにアクセスできない');
-- アプリ名（app_brand）だけは未ログインでも読める（ログイン画面に出すため）。他の設定は読めない・書けない
select is((select count(*)::int from call_rules where key = 'app_brand'), 1, '匿名でもアプリ名は読める');
select is((select count(*)::int from call_rules where key <> 'app_brand'), 0, '匿名はアプリ名以外の設定を読めない');
select throws_ok($$update call_rules set value = '{"name":"x","tagline":"","mark":"x"}' where key = 'app_brand'$$, '42501', null, '匿名はアプリ名を変更できない');
reset role;

-- ---------- 架電担当 ----------
select pg_temp.login('caller01@example.test');
select is((select count(*)::int from call_rules where key in ('app_brand', 'nav_layout')), 2, 'ログイン後はアプリ名・メニューの並びを読める');
select is_empty($$update call_rules set value = '[]' where key = 'nav_layout' returning key$$, '架電担当はメニューの並びを変更できない');
select ok((select count(*) from contacts where id = (select c1 from t)) = 1, '架電担当は自分の担当顧客を見られる');
select is((select count(*) from contacts where id = (select c2 from t))::int, 0, '架電担当は他人の担当顧客を見られない');
select is((select count(*) from call_logs where user_id = (select u2 from t))::int, 0, '架電担当は他人の通話ログを見られない');
select is((select count(*) from audit_logs)::int, 0, '架電担当は操作ログを見られない');
select is((select count(*) from export_logs)::int, 0, '架電担当は出力ログを見られない');
select throws_ok($$select contacts_export('{"filter":{"op":"and","rules":[]}}'::jsonb, 'test')$$, '42501', null, '架電担当は CSV 出力できない');
select throws_ok($$select suppression_release((select id from suppression_list limit 1), 'test reason')$$, '42501', null, '架電担当は架電禁止を解除できない');
select throws_ok($$select consent_bulk_grant('{"op":"and","rules":[]}'::jsonb, 'basis text', 'v1')$$, '42501', null, '架電担当は利用許諾を一括登録できない');
select throws_ok($$select goal_set('org','2026-11','calls',1)$$, '42501', null, '架電担当は目標を設定できない');
select throws_ok($$select cl_segment_counts(null)$$, '42501', null, '架電担当は架電リストの区分表を見られない');
select throws_ok($$select cl_segment_lists('大阪府')$$, '42501', null, '架電担当は区分リストの一覧を見られない');
select throws_ok($$select cl_pref_list_summary()$$, '42501', null, '架電担当は都道府県ごとのリスト集計を見られない');
select throws_ok($$select cl_members(gen_random_uuid())$$, '42501', null, '架電担当はリストのお客様一覧を見られない');
update call_rules set value = '1' where key = 'lock_ttl_minutes';
select is((select value from call_rules where key = 'lock_ttl_minutes'), '10'::jsonb, '架電担当は架電ルールを変更できない（RLS で 0 行更新）');
select throws_ok($$insert into audit_logs(action) values ('fake')$$, '42501', null, '操作ログは直接書き込めない');
select throws_ok($$select cc_open((select c2 from t))$$, null, null, '他人の担当顧客は架電センターで開けない');

-- ---------- 経営陣 ----------
select pg_temp.logout();
select pg_temp.login('exec@example.test');
select is((select count(*) from contacts)::int, 0, '経営陣は顧客の個人情報を見られない');
select is((select count(*) from contact_phones)::int, 0, '経営陣は電話番号を見られない');
select ok((select kpi_dashboard('{}'::jsonb)->>'scope') = 'all', '経営陣は全体の KPI を見られる');

-- ---------- チームリーダー ----------
select pg_temp.logout();
select pg_temp.login('tl1@example.test');
select ok((select kpi_dashboard('{}'::jsonb)->>'scope') = 'team', 'TL の KPI はチーム範囲');
select is((select count(*) from users u where u.id = any(kpi_scope_users('{}'::jsonb)) and not exists(
  select 1 from team_members tm join team_members me on me.team_id = tm.team_id
  where tm.user_id = u.id and me.user_id = app_user_id() and me.is_leader))::int, 0, 'TL は他チームの実績を集計範囲に含めない');

-- ---------- 管理者 ----------
select pg_temp.logout();
select pg_temp.login('admin@example.test');
select throws_ok($$select admin_update_user(app_user_id(), 'x', 'suspended', '{admin}', '{}')$$, '42501', null, '管理者は自分自身を利用停止にできない');
select lives_ok($$select goal_set('org', '2030-01', 'calls', 100)$$, '管理者は目標を設定できる');
select ok(exists(select 1 from audit_logs where action = 'insert:goals'), '設定変更は操作ログに記録される');

-- ---------- CSV 取り込み ----------
select pg_temp.logout();
select pg_temp.login('caller01@example.test');
select throws_ok($$select import_start('app-test', 1)$$, 'P0001', 'FORBIDDEN', '架電担当者は CSV 取り込みを開始できない');
select pg_temp.logout();
select pg_temp.login('admin@example.test');
create temp table j as select import_start('app-test', 3, '2024年書面同意（テスト）') as id;
select lives_ok($$select import_contacts((select id from j), '[
  {"recordId":"T1","lastName":"取込","firstName":"一郎","phones":["+819011110001"],"consent":"granted"},
  {"recordId":"T2","lastName":"取込","firstName":"二郎","phones":["+819011110001"]},
  {"recordId":"T3","lastName":"取込","firstName":"三郎","phones":["+819011110003"],"consent":"denied"}
]'::jsonb, '[{"recordId":"T4","code":"no_name"}]'::jsonb)$$, '管理者は取り込める');
select is((select count(*)::int from contact_sources where source_app_id = 'app-test'), 3, '3件登録');
select is((select callable from contacts c join contact_sources s on s.contact_id = c.id where s.source_record_id = 'T2' and s.source_app_id = 'app-test'), false,
  '許諾列が空の顧客は架電不可');
select is((select consent_status::text from contacts c join contact_sources s on s.contact_id = c.id where s.source_record_id = 'T1' and s.source_app_id = 'app-test'), 'granted',
  '根拠付きで許諾ありの顧客のみ許諾反映');
select is((select count(*)::int from duplicate_candidates d join contact_sources s on s.contact_id in (d.contact_id_a, d.contact_id_b)
  where s.source_app_id = 'app-test' and s.source_record_id = 'T2'), 1, '同じ電話番号は重複候補になり統合しない');
select lives_ok($$select import_contacts((select id from j), '[{"recordId":"T1","lastName":"取込","firstName":"一郎改","phones":["+819011110001"]},
  {"recordId":"T3","lastName":"取込","firstName":"三郎","consent":"granted"}]'::jsonb)$$, '再投入できる');
select is((select count(*)::int from contact_sources where source_app_id = 'app-test'), 3, '再投入しても二重登録しない');
select is((select consent_status::text from contacts c join contact_sources s on s.contact_id = c.id where s.source_record_id = 'T3' and s.source_app_id = 'app-test'), 'denied',
  '拒否済みの顧客は取り込みで許諾に戻らない');

-- ---------- kintone API 取り込み ----------
select pg_temp.logout();
select pg_temp.login('caller01@example.test');
select throws_ok($$select import_start_source('kintone_api', '99', 1)$$, 'P0001', 'FORBIDDEN', '架電担当者は kintone 取り込みを開始できない');
select pg_temp.logout();
select pg_temp.login('admin@example.test');
select throws_ok($$select import_start_source('other', '99', 1)$$, 'P0001', 'VALIDATION', '取り込み元は csv / kintone_api のみ');
create temp table jk as select import_start_source('kintone_api', 'app-test', 2) as id;
select lives_ok($$select import_contacts((select id from jk), '[
  {"recordId":"T1","lastName":"取込","firstName":"一郎API","phones":["+819011110001"]},
  {"recordId":"K9","lastName":"API","firstName":"新規","phones":[]}
]'::jsonb)$$, 'kintone API のジョブで取り込める');
select is((select count(*)::int from contact_sources where source_app_id = 'app-test'), 4, 'CSV で取り込み済みのレコードは API でも二重登録しない');
select lives_ok($$select import_contacts((select id from jk), (select jsonb_agg(jsonb_build_object('recordId', 'C' || g, 'lastName', '共通', 'phones', jsonb_build_array('+819000000000'))) from generate_series(1, 7) g))$$,
  '同じ番号の 7 人を取り込める');
select is((select count(*)::int from duplicate_candidates d join contact_sources s on s.contact_id in (d.contact_id_a, d.contact_id_b)
  where s.source_app_id = 'app-test' and s.source_record_id like 'C%'), 0, '6 人以上が共有する番号は重複候補にしない（共通の番号）');
select lives_ok($$select import_set_resume((select id from jk), 120)$$, '再開位置を記録できる');
select lives_ok($$select import_set_resume((select id from jk), 50)$$, '小さい値は無視（後戻りしない）');
select lives_ok($$select import_finish((select id from jk), 'completed')$$, 'kintone API のジョブを完了できる');
select is((select resume_after || ':' || status from sync_jobs where id = (select id from jk)), '120:completed', '再開位置と状態が残る');

-- ---------- 架電禁止の伝播 ----------
select pg_temp.logout();
select is((select count(*) from contacts c join suppression_list s on s.contact_id = c.id and s.released_at is null where c.callable)::int, 0,
  '架電禁止の顧客は架電可能にならない');

-- ---------- 顧客分析（性別・年代・居住地） ----------
select pg_temp.logout();
select pg_temp.login('caller01@example.test');
select throws_ok($$select contact_segments()$$, 'P0001', 'FORBIDDEN', '架電担当者は顧客分析を見られない');
select pg_temp.logout();
select pg_temp.login('admin@example.test');
select ok((select bool_and(not (e ? 'last_name') and not (e ? 'full_name') and not (e ? 'email') and e ? 'n')
           from jsonb_array_elements(contact_segments()) e), '顧客分析は人数のみ返し、氏名・連絡先を含まない');
create temp table j2 as select import_start('app-test-2', 2) as id;
select lives_ok($$select import_contacts((select id from j2), '[
  {"recordId":"G1","lastName":"属性","firstName":"一","phones":[],"gender":"female","birthDate":"1990-04-01","birthYear":1990},
  {"recordId":"G2","lastName":"属性","firstName":"二","phones":[],"gender":"unknown-value","birthYear":1985}
]'::jsonb)$$, '性別・生年月日つきで取り込める');
select is((select gender || ':' || birth_date::text || ':' || birth_year from contacts c join contact_sources s on s.contact_id = c.id
           where s.source_app_id = 'app-test-2' and s.source_record_id = 'G1'), 'female:1990-04-01:1990', '性別・生年月日が保存される');
select is((select coalesce(gender, 'null') || ':' || birth_year from contacts c join contact_sources s on s.contact_id = c.id
           where s.source_app_id = 'app-test-2' and s.source_record_id = 'G2'), 'null:1985', '不正な性別は保存せず、年齢由来の生まれ年は保存する');

-- ---------- 年収の帯・条件ビルダーの細分化項目（2026-11-30） ----------
select lives_ok($$select import_contacts((select id from j2), '[
  {"recordId":"I1","lastName":"年収","firstName":"一","phones":[],"incomeBand":"300","birthYear":1990},
  {"recordId":"I2","lastName":"年収","firstName":"二","phones":[],"incomeBand":"3500000"}
]'::jsonb)$$, '年収の帯つきで取り込める');
select is((select string_agg(coalesce(income_band, 'null'), ',' order by s.source_record_id) from contacts c join contact_sources s on s.contact_id = c.id
           where s.source_app_id = 'app-test-2' and s.source_record_id in ('I1', 'I2')), '300,null', '年収は決まった帯だけ保存し、金額は保存しない');
select throws_ok($$update contacts set income_band = '3500000' where false or id = (select contact_id from contact_sources where source_record_id = 'I1' and source_app_id = 'app-test-2')$$,
  '23514', null, '帯以外の年収は DB でも保存できない');
select ok((select (cl_preview('{"op":"and","rules":[{"field":"income_band","operator":"in","value":["300"]},{"field":"age","operator":"gte","value":"30"},{"field":"gender","operator":"in","value":["unknown"]}]}'::jsonb)->>'matched')::int >= 1),
  '年収帯・年齢・性別（不明）で絞り込める');
select throws_ok($$select compile_filter('{"field":"loan_status","operator":"eq","value":"x"}'::jsonb)$$, '22023', null, 'ローン等の項目は条件に使えない');
select lives_ok($$select import_contacts((select id from j2), '[
  {"recordId":"E1","lastName":"雇用","firstName":"一","phones":[],"employment":"full_time","debtBand":"none"},
  {"recordId":"E2","lastName":"雇用","firstName":"二","phones":[],"employment":"賃貸"}
]'::jsonb)$$, '雇用形態つきで取り込める');
select is((select string_agg(coalesce(employment_type, 'null'), ',' order by s.source_record_id) from contacts c join contact_sources s on s.contact_id = c.id
           where s.source_app_id = 'app-test-2' and s.source_record_id in ('E1', 'E2')), 'full_time,null', '雇用形態は決まった区分だけ保存する');
select is((select debt_band from contacts c join contact_sources s on s.contact_id = c.id
           where s.source_app_id = 'app-test-2' and s.source_record_id = 'E1'), 'none', '借入額は帯だけ保存する');
select pg_temp.logout();
select pg_temp.login('admin@example.test');
select is(consent_bulk_grant('{"op":"and","rules":[{"field":"primary_source","operator":"eq","value":"kintone"}]}'::jsonb, '分割登録のテスト', 'v1', null, 3), 3, '利用許諾の一括登録は指定件数ずつ分けて実行できる');
select ok(consent_bulk_grant('{"op":"and","rules":[{"field":"primary_source","operator":"eq","value":"kintone"}]}'::jsonb, '分割登録のテスト', 'v1', null, 100000) <= 20000, '1 回あたりの件数は 20,000 件までに制限する');
select ok((consent_status_counts() ? 'granted'), '管理者は利用許諾の状況別件数を取得できる');
select pg_temp.logout();
select pg_temp.login('caller01@example.test');
select throws_ok($$select consent_status_counts()$$, '42501', null, '架電担当は状況別件数を取得できない');

-- ---------- ホーム画面の集計（2026-11-30 UI/UX 改善） ----------
select pg_temp.logout();
select pg_temp.login('caller01@example.test');
select is(home_summary()->>'scope', 'user', '架電担当のホーム集計は自分だけ');
select is(jsonb_array_length(home_summary()->'members'), 1, '架電担当には他の担当者の実績を返さない');
select is(home_summary('{"userId":"00000000-0000-0000-0000-000000000000"}'::jsonb)->>'scope', 'user', '架電担当は他人の ID を指定しても自分の範囲のまま');
select pg_temp.logout();
select pg_temp.login('exec@example.test');
select is(home_summary()->>'scope', 'all', '経営陣は全体の集計を見られる');
select ok(not exists(select 1 from jsonb_array_elements(home_summary()->'apptsTodayList') x where x->>'name' is not null), '経営陣には顧客名を返さない');
select pg_temp.logout();
select throws_ok($$select home_summary()$$, null, null, '未ログインではホーム集計を取得できない');

-- ---------- 顧客一覧の全件数（RLS で見える範囲だけ数える） ----------
select pg_temp.login('caller01@example.test');
select is(contacts_search_count('{"filter":{"op":"and","rules":[]}}'::jsonb), (select count(*) from contacts where deleted_at is null), '架電担当の件数は RLS で見える顧客だけ');
select pg_temp.logout();
select pg_temp.login('admin@example.test');
select is(contacts_search_count('{"filter":{"op":"and","rules":[]}}'::jsonb), (select count(*) from contacts where deleted_at is null), '管理者は全件を数えられる');
select pg_temp.logout();

-- ---------- DM（メール）配信 → 反応者に架電（P2-DM-01） ----------
select pg_temp.login('caller01@example.test');
select throws_ok($$select dm_preview('{}'::jsonb)$$, '42501', null, '架電担当は DM の対象者を抽出できない');
select throws_ok($$select dm_campaign_create('x', 'x', 'x', '{}'::jsonb, 5)$$, '42501', null, '架電担当は DM 配信を作成できない');
select is((select count(*) from dm_recipients)::int, 0, '架電担当は DM の送信先を見られない');
select pg_temp.logout();

select pg_temp.login('admin@example.test');
select ok((dm_preview('{}'::jsonb)->>'eligible')::int > 0, '管理者は DM の対象者数を確認できる');
select is((dm_preview('{"op":"and","rules":[{"field":"consent_status","operator":"in","value":["unknown"]}]}'::jsonb)->>'eligible')::int, 0, '利用許諾が未確認の人は DM の対象にならない');
create temp table dm_t as select dm_campaign_create('テスト配信', '{姓}様へ', '本文', '{}'::jsonb, 5) as cid;
grant select on dm_t to authenticated, anon;
select is((select target_count from dm_campaigns where id = (select cid from dm_t)), 5, 'DM 配信は上限件数まで対象者を確定する');
select ok(not exists(select 1 from dm_recipients r join contacts c on c.id = r.contact_id where r.campaign_id = (select cid from dm_t)
  and (c.consent_status <> 'granted' or c.is_suppressed or c.email_normalized is null)), 'DM の対象は許諾済・架電禁止なし・メールありだけ');
select throws_ok($$select dm_claim_batch((select cid from dm_t), 3)$$, '22023', null, '送信者情報が未設定なら送信できない');
select lives_ok($$select dm_settings_update('{"sender_name":"テスト社","sender_email":"dm@example.test","sender_address":"東京都千代田区1-1","sender_contact":"03-0000-0000","daily_limit":300,"resend_interval_days":30}'::jsonb)$$, '管理者は送信者情報を設定できる');
select is(jsonb_array_length(dm_claim_batch((select cid from dm_t), 3)->'items'), 3, '送信対象を指定件数だけ取り出せる');
select is(jsonb_array_length(dm_claim_batch((select cid from dm_t), 50)->'items'), 2, '一度取り出した送信先は二重に取り出さない');
select is(dm_record_results((select jsonb_agg(jsonb_build_object('id', id, 'ok', true, 'provider', 'mock')) from dm_recipients where campaign_id = (select cid from dm_t))), 5, '送信結果を記録できる');
select is(dm_record_results((select jsonb_agg(jsonb_build_object('id', id, 'ok', true, 'provider', 'mock')) from dm_recipients where campaign_id = (select cid from dm_t))), 0, '送信結果の二重記録は無視される');
select is(dm_claim_batch((select cid from dm_t), 50)->>'reason', 'done', '送り終えた配信は完了になる');
create temp table dm_tok as select token, contact_id from dm_recipients where campaign_id = (select cid from dm_t) order by id limit 2;
grant select on dm_tok to authenticated, anon;
create temp table dm_tok3 as select token from dm_recipients where campaign_id = (select cid from dm_t) order by id offset 2 limit 1;
grant select on dm_tok3 to authenticated, anon;
select lives_ok($$select dm_booking_update('{"weekdays":[1,2,3,4,5],"start_hour":10,"end_hour":19,"slot_minutes":60,"capacity":1,"days_ahead":14,"lead_hours":2,"valid_days":14}'::jsonb)$$, '管理者は予約カレンダーの受付枠を設定できる');
select pg_temp.logout();
create temp table dm_slot as select (x->>'at')::timestamptz as at
  from jsonb_array_elements(dm_reply_view((select token from dm_tok order by token limit 1))->'slots') d, jsonb_array_elements(d->'slots') x
  where (x->>'ok')::boolean order by 1 limit 1;
grant select on dm_slot to authenticated, anon;

set local role anon;
select ok(dm_reply_view((select token from dm_tok order by token limit 1)) ? 'lastName'
  and not (dm_reply_view((select token from dm_tok order by token limit 1)) ?| array['name', 'firstName', 'phone', 'email', 'address']), '専用ページは宛名（姓）だけを返し、ほかの個人情報は返さない');
select ok(jsonb_array_length(dm_reply_view((select token from dm_tok order by token limit 1))->'slots') > 0, '専用ページに予約できる日時の一覧が出る');
select ok(dm_reply_submit((select token from dm_tok order by token limit 1), 'call_wanted', 'weekend'), '本人はログインなしで「電話希望」を送れる');
select ok(dm_reply_submit((select token from dm_tok order by token desc limit 1), 'opt_out'), '本人はログインなしで配信停止できる');
select ok(not dm_reply_submit('AAAAAAAAAAAAAAAAAAAAAAAA', 'call_wanted'), '存在しないトークンでは記録されない');
select ok(dm_mark_opened((select token from dm_tok3)), '専用ページの表示（開封）を記録できる');
select ok(not dm_mark_opened('AAAAAAAAAAAAAAAAAAAAAAAA'), '存在しないトークンの開封は記録されない');
select is(dm_book((select token from dm_tok order by token limit 1), (select at from dm_slot), 'within_3m', '土日休み希望')->>'ok', 'true', '本人はカレンダーから電話の日時を予約できる');
select is(dm_book((select token from dm_tok order by token desc limit 1), (select at from dm_slot))->>'reason', 'full', '1 枠の人数を超える予約はできない');
select is(dm_book((select token from dm_tok order by token limit 1), (select at from dm_slot) + interval '1 minute')->>'reason', 'full', '受付枠にない日時は予約できない');
select is(dm_meet_target((select token from dm_tok order by token limit 1), 'https://evil.example/abc-defg-hij'), null, 'Meet 以外の URL では送り先を返さない');
select is(dm_meet_target((select token from dm_tok order by token limit 1), 'https://meet.google.com/abc-defg-hij')->>'test', 'false', '予約した人の Meet の URL を記録し、送り先を返す');
select is(dm_meet_target((select token from dm_tok order by token limit 1), 'https://meet.google.com/abc-defg-hij'), null, '同じ予約に Meet の URL を 2 回は送らない');
select is(dm_reply_view((select token from dm_tok order by token limit 1))->>'meetUrl', 'https://meet.google.com/abc-defg-hij', '専用ページに Meet の URL が出る');
select throws_ok('select count(*) from dm_recipients', '42501', null, '匿名は DM の送信先を読めない');
reset role;

select pg_temp.login('admin@example.test');
select is((cl_preview('{"op":"and","rules":[{"field":"dm_response","operator":"in","value":["call_wanted"]}]}'::jsonb)->>'matched')::int, 1, '架電リストの条件で DM の電話希望者を抽出できる');
select ok(exists(select 1 from dm_optouts o join dm_tok t on t.contact_id = o.contact_id), '配信停止はメールアドレスで記録される');
select ok((select bool_and(c.next_call_at = r.booked_slot or c.queue_state not in ('new', 'recall')) from dm_recipients r join contacts c on c.id = r.contact_id
  where r.token = (select token from dm_tok order by token limit 1)), '予約した人は予約の日時から架電センターに出る');
select ok((cl_preview('{"op":"and","rules":[{"field":"dm_response","operator":"in","value":["opened"]}]}'::jsonb)->>'matched')::int >= 1, '架電リストの条件で専用ページを見た人を抽出できる');
select ok((dm_campaign_stats((select cid from dm_t))->0->>'booked')::int = 1 and (dm_campaign_stats((select cid from dm_t))->0->>'opened')::int >= 2, '配信ごとに開封数・予約数を集計できる');
select ok(not exists(select 1 from dm_recipients r join dm_tok t on t.contact_id = r.contact_id
  where r.campaign_id = dm_campaign_create('二回目', 'x', 'x', '{}'::jsonb, 10000)), '反応済み・配信停止・最近送った人には再送しない');
select pg_temp.logout();

-- ---------- DM を SMS で送る（P2-DM-02） ----------
select pg_temp.login('caller01@example.test');
select throws_ok($$select dm_claim_sms_batch(gen_random_uuid(), array['1'], 1)$$, '42501', null, '架電担当は SMS を送れない');
select throws_ok($$select dm_sms_webhook_set(repeat('a', 64))$$, '42501', null, '架電担当は SMS の受信設定を変えられない');
select pg_temp.logout();
select pg_temp.login('admin@example.test');
select ok((dm_preview('{}'::jsonb, 'sms')->>'eligible')::int > 0, 'SMS の対象者数を確認できる');
select throws_ok($$select dm_campaign_create('長すぎ', '', repeat('あ', 301), '{}'::jsonb, 5, 'sms')$$, '22023', null, 'SMS の本文は 300 文字まで');
select lives_ok($$select dm_settings_update('{"sender_name":"テスト社","sender_email":"","sender_address":"東京都千代田区1-1","sender_contact":"03-0000-0000","daily_limit":300,"resend_interval_days":30,"sms_daily_limit_per_device":1,"sms_interval_seconds":30}'::jsonb)$$, 'SMS の端末ごとの上限・間隔を設定できる');
create temp table sms_t as select dm_campaign_create('SMSテスト', '', '{姓}様 ご案内', '{}'::jsonb, 4, 'sms') as cid;
grant select on sms_t to authenticated, anon;
select ok(not exists(select 1 from dm_recipients r where r.campaign_id = (select cid from sms_t) and not exists(select 1 from contact_phones p where p.contact_id = r.contact_id and p.is_valid and p.phone_e164 ~ '^\+81[789]0')), 'SMS の対象は携帯番号がある人だけ');
select throws_ok($$select dm_claim_batch((select cid from sms_t), 5)$$, '22023', null, 'SMS の配信をメールとして送ることはできない');
create temp table sms_c as select dm_claim_sms_batch((select cid from sms_t), array['1','2'], 1) as j;
grant select on sms_c to authenticated, anon;
select is(jsonb_array_length((select j from sms_c)->'items'), 2, '1 回の送信で端末ごとに 1 通ずつ取り出す');
select is((select count(distinct x->>'deviceKey') from jsonb_array_elements((select j from sms_c)->'items') x)::int, 2, '送信する端末を割り振る');
select ok((select bool_and((x->>'phone') ~ '^\+81[789]0') from jsonb_array_elements((select j from sms_c)->'items') x), '宛先は携帯番号');
select is(dm_record_results((select jsonb_agg(jsonb_build_object('id', x->>'id', 'ok', true, 'provider', 'mock')) from jsonb_array_elements((select j from sms_c)->'items') x)), 2, 'SMS の送信結果を記録できる');
select is(dm_claim_sms_batch((select cid from sms_t), array['1','2'], 1)->>'reason', 'daily_limit', '端末ごとの 1 日の上限で止まる');
select is(dm_classify_sms_reply(' はい、お願いします '), 'call_wanted', '「はい」の返信は電話希望');
select is(dm_classify_sms_reply('配信停止してください'), 'opt_out', '「停止」の返信は配信停止');
select is(dm_classify_sms_reply('どちら様ですか？'), 'replied', 'それ以外の返信は要確認');
select lives_ok($$select dm_sms_webhook_set(encode(extensions.digest('testkey_abcdefghijklmnopqrstu', 'sha256'), 'hex'))$$, '返信受け取りの鍵を登録できる');
create temp table sms_ph as select x->>'phone' as phone, (x->>'id')::uuid as rid from jsonb_array_elements((select j from sms_c)->'items') x;
grant select on sms_ph to authenticated, anon;
select pg_temp.logout();

set local role anon;
select is(dm_sms_inbound('wrongkey_abcdefghijklmnopqrst', (select phone from sms_ph order by rid limit 1), 'はい'), 'unauthorized', '鍵が違う返信は記録しない');
select is(dm_sms_inbound('testkey_abcdefghijklmnopqrstu', (select phone from sms_ph order by rid limit 1), 'はい'), 'call_wanted', '「はい」の返信で電話希望になる');
select is(dm_sms_inbound('testkey_abcdefghijklmnopqrstu', (select phone from sms_ph order by rid desc limit 1), '停止'), 'opt_out', '「停止」の返信で配信停止になる');
reset role;
select ok(exists(select 1 from dm_optouts o where o.phone_hash = phone_hash((select phone from sms_ph order by rid desc limit 1))), '配信停止は電話番号で記録される');

select pg_temp.login('pm@example.test');
create temp table dm_test_tok as select dm_test_link_create('テスト') as token;
grant select on dm_test_tok to authenticated, anon;
select ok((select token from dm_test_tok) ~ '^[A-Za-z0-9_-]{10,40}$', 'PM はテスト送信用のリンクを作れる');
reset role;
set local role anon;
select is(dm_reply_view((select token from dm_test_tok))->>'test', 'true', 'テスト用リンクは専用ページをテスト表示で開ける');
select ok(dm_is_test_token((select token from dm_test_tok)) and not dm_mark_opened((select token from dm_test_tok)), 'テスト用リンクは開封を記録しない');
select throws_ok('select count(*) from dm_test_links', '42501', null, '匿名はテスト用リンクの一覧を読めない');
select is(dm_meet_target((select token from dm_test_tok), 'https://meet.google.com/abc-defg-hij', now()), null, '送り先のないテスト用リンクには Meet の URL を送らない');
reset role;
select pg_temp.login('pm@example.test');
select ok(jsonb_array_length(cl_segment_counts('大阪府')) > 0, 'PM は区分表（雇用形態×年齢）を見られる');
select is(jsonb_typeof(cl_segment_lists('大阪府')), 'array', 'PM は区分リストの一覧を見られる');
select is(jsonb_typeof(cl_members(gen_random_uuid())->'rows'), 'array', 'PM はリストのお客様一覧を見られる');
reset role;

select ok(contact_name_bad('、、') and contact_name_bad('A') and contact_name_bad('....'), '記号だけ・1文字だけの名前は名前不備');
select ok(not contact_name_bad('山田 太郎') and not contact_name_bad('Ahmet Rezdar') and not contact_name_bad('ﾔﾏﾀﾞ'), '通常の名前（漢字・ローマ字・半角カナ）は名前不備ではない');

-- ---------- DM の対象者数を速く数える（P2-DM-05）：送信の対象と同じ数になる ----------
select pg_temp.login('admin@example.test');
create temp table pv_fast as select dm_preview('{}'::jsonb, 'sms') as sms, dm_preview('{}'::jsonb, 'email') as email;
select pg_temp.logout();
create or replace function pg_temp.eligible_count(p_channel text) returns int language plpgsql as $$
declare n int;
begin
  execute format('select count(*) from contacts c where %s', dm_eligible_sql((rule('dm_settings')->>'resend_interval_days')::int, p_channel)) into n;
  return n;
end $$;
select is(((select sms from pv_fast)->>'eligible')::int, pg_temp.eligible_count('sms'), 'SMS の対象者数は送信の対象と同じ数');
select is(((select email from pv_fast)->>'eligible')::int, pg_temp.eligible_count('email'), 'メールの対象者数は送信の対象と同じ数');

-- ---------- 開いた人を配信の架電担当に割り当てる（P2-DM-06） ----------
select pg_temp.login('caller01@example.test');
select throws_ok($$select dm_campaign_set_caller((select cid from sms_t), null)$$, '42501', null, '架電担当は配信の担当を決められない');
select pg_temp.logout();
select pg_temp.login('admin@example.test');
select throws_ok($$select dm_campaign_set_caller((select cid from sms_t), (select id from users where email = 'pm@example.test'))$$, '22023', null, '架電できない人は配信の担当にできない');
select ok(exists(select 1 from dm_callers() where name is not null), '配信の担当の候補を一覧できる');
select lives_ok($$select dm_campaign_set_caller((select cid from sms_t), (select id from users where email = 'caller02@example.test'))$$, '配信の担当を決められる');
select pg_temp.logout();
create temp table route_r as select r.id, r.contact_id, r.token from dm_recipients r
  where r.campaign_id = (select cid from sms_t) and r.opened_at is null and r.response is null limit 1;
update dm_recipients set status = 'sending', claimed_at = now() where id = (select id from route_r) and status = 'queued';
update dm_recipients set status = 'sent', sent_at = now() where id = (select id from route_r);
select is((select count(*)::int from route_r), 1, '開封前の宛先がある');
select ok(dm_mark_opened((select token from route_r)), '専用ページを開く');
select is((select u.email from assignments a join users u on u.id = a.user_id where a.contact_id = (select contact_id from route_r) and a.released_at is null),
  'caller02@example.test', '開いた人は配信の担当に割り当てられる');
select is((select count(*)::int from assignments where contact_id = (select contact_id from route_r) and released_at is null), 1, '担当は 1 人だけ');

grant select on route_r to authenticated;
select pg_temp.login('caller02@example.test');
select ok(exists(select 1 from jsonb_array_elements(dm_live(72)) x where x->>'contactId' = (select contact_id::text from route_r)), '担当の架電者は、自分に割り当てられた開封者をリアルタイム一覧で見られる');
select pg_temp.login('caller01@example.test');
select ok(not exists(select 1 from jsonb_array_elements(dm_live(72)) x where x->>'contactId' = (select contact_id::text from route_r)), 'ほかの架電者の担当の開封者は見えない');
select pg_temp.login('admin@example.test');
select ok(exists(select 1 from jsonb_array_elements(dm_live(72)) x where x->>'contactId' = (select contact_id::text from route_r)), '管理者は全員分を見られる');
select pg_temp.logout();
set local role anon;
select throws_ok('select dm_live(72)', '42501', null, '匿名はリアルタイム一覧を見られない');
reset role;

-- 専用ページのデザイン（P2-DM-16）：架電担当は変えられない、管理者は変えられる
select pg_temp.login('caller01@example.test');
select throws_ok($$select dm_campaign_set_lp_variant((select id from dm_campaigns limit 1), 2)$$, '42501', null, '架電担当は専用ページのデザインを変えられない');
select pg_temp.login('admin@example.test');
select throws_ok($$select dm_campaign_set_lp_variant(gen_random_uuid(), 3)$$, '22023', null, '1・2 以外のデザインは選べない');
select pg_temp.logout();

-- MFA 必須はシステム管理者だけ（P1-AUTH-03）：MFA 未完了（aal1）でも PM は管理権限、管理者は無し
select pg_temp.logout();
update call_rules set value = 'true' where key = 'mfa_required';  -- 本番と同じ設定で確認（テストの終わりで rollback）
select set_config('role', 'postgres', true);
select set_config('request.jwt.claims', json_build_object('sub', (select id from auth.users where email = 'pm@example.test'), 'role', 'authenticated', 'aal', 'aal1')::text, true);
select set_config('role', 'authenticated', true);
select ok(is_manager(), 'PM は MFA なし（aal1）でも管理権限を持つ');
select set_config('role', 'postgres', true);
select set_config('request.jwt.claims', json_build_object('sub', (select id from auth.users where email = 'admin@example.test'), 'role', 'authenticated', 'aal', 'aal1')::text, true);
select set_config('role', 'authenticated', true);
select ok(not is_manager(), '管理者は MFA なし（aal1）では管理権限を持たない');
select pg_temp.logout();

select * from finish();
rollback;
