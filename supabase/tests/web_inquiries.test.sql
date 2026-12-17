-- P4-01・02・07・08 外部 HP・LP からの問い合わせ受信・新規反響・経路別 KPI（pgTAP）。前提：pnpm db:reset 済み（架空データ）
begin;
select plan(39);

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
-- 架空の問い合わせ本文（ルート側で正規化した後の形）
create or replace function pg_temp.payload(p_event text, p_first jsonb, p_extra jsonb default '{}') returns jsonb language sql as $$
  select jsonb_build_object(
    'schemaVersion', '1', 'eventId', p_event, 'sourceSite', 'iegao-career-web', 'formType', 'inquiry',
    'submittedAt', now(),
    'customer', jsonb_build_object('name', '架空 太郎', 'nameKana', 'カクウ タロウ', 'phoneE164', '+819000000001', 'email', p_event || '@example.test',
      'age', 25, 'prefecture', '東京都', 'currentJob', '営業', 'currentIncomeBand', '300', 'desiredIncomeBand', '500',
      'consultation', '年収を上げたい', 'preferredContactMethod', 'phone', 'preferredContactTime', '平日18時以降') || coalesce(p_extra->'customer', '{}'),
    'consent', jsonb_build_object('privacyPolicyAgreed', true, 'contactAgreed', true, 'privacyPolicyVersion', '2026-12') || coalesce(p_extra->'consent', '{}'),
    'marketing', jsonb_build_object('firstTouch', p_first, 'articleId', 'art-1', 'articleTitle', '20代の年収の上げ方') || coalesce(p_extra->'marketing', '{}'))
$$;
create or replace function pg_temp.recv(p_key text, p_payload jsonb) returns jsonb language sql as $$
  select web_inquiry_receive(p_key, p_payload->>'eventId', p_payload, encode(extensions.digest(p_payload::text, 'sha256'), 'hex'))
$$;

-- ---------- API キー ----------
select pg_temp.login('pm@example.test');
select throws_ok($$ select inquiry_api_key_create('x', 'live', 'iegao_live_aaaa', repeat('a', 64)) $$, '42501', null, 'PM は API キーを発行できない');
select pg_temp.login('admin@example.test');
select lives_ok($$ select inquiry_api_key_create('Codex HP', 'live', 'iegao_live_TEST', encode(extensions.digest('iegao_live_' || repeat('L', 43), 'sha256'), 'hex')) $$, '管理者は本番キーを発行できる');
select lives_ok($$ select inquiry_api_key_create('Codex test', 'test', 'iegao_test_TEST', encode(extensions.digest('iegao_test_' || repeat('T', 43), 'sha256'), 'hex')) $$, '管理者はテストキーを発行できる');
select throws_ok($$ select key_hash from inquiry_api_keys $$, '42501', null, '画面からキーのハッシュは読めない');

-- ---------- 受信（未ログインの送信元サーバー） ----------
select pg_temp.anon();
select is(pg_temp.recv('iegao_live_' || repeat('X', 43), pg_temp.payload('evt-wrongkey-1', '{}'))->>'error', 'UNAUTHENTICATED', 'キーが違えば受け付けない');
select throws_ok($$ select * from web_inquiries $$, '42501', null, '匿名は問い合わせを読めない');

select is(pg_temp.recv('iegao_live_' || repeat('L', 43),
  pg_temp.payload('evt-chatgpt-0001', '{"at":"2026-12-10T09:00:00+09:00","landingUrl":"https://career.example.test/lp","referrerUrl":"https://chatgpt.com/"}'))->>'status',
  'created', '本番キーで受け付けると created');
select is(pg_temp.recv('iegao_live_' || repeat('L', 43),
  pg_temp.payload('evt-chatgpt-0001', '{"at":"2026-12-10T09:00:00+09:00","landingUrl":"https://career.example.test/lp","referrerUrl":"https://chatgpt.com/"}'))->>'status',
  'duplicate', '同じ eventId・同じ中身の再送は duplicate（二重登録しない）');
select is(pg_temp.recv('iegao_live_' || repeat('L', 43), pg_temp.payload('evt-chatgpt-0001', '{"landingUrl":"https://career.example.test/other"}'))->>'error',
  'IDEMPOTENCY_CONFLICT', '同じ eventId で中身が違えば 409 相当');

select set_config('role', 'postgres', true);
select is((select count(*)::int from web_inquiries where event_id = 'evt-chatgpt-0001'), 1, '問い合わせは 1 件だけ');
select is((select first_channel || '/' || first_channel_basis from web_inquiries where event_id = 'evt-chatgpt-0001'), 'chatgpt/referrer', '参照元 chatgpt.com は ChatGPT');
select is((select c.callable from web_inquiries w join contacts c on c.id = w.contact_id where w.event_id = 'evt-chatgpt-0001'), true, '同意あり・電話ありなら架電可能');
select is((select c.primary_source from web_inquiries w join contacts c on c.id = w.contact_id where w.event_id = 'evt-chatgpt-0001'), 'lp', '顧客の流入元は lp');
select is((select c.income_band from web_inquiries w join contacts c on c.id = w.contact_id where w.event_id = 'evt-chatgpt-0001'), '300', '年収は帯だけ');
select is((select payload from web_inquiry_inbox where event_id = 'evt-chatgpt-0001'), null, '処理後は受付箱の本文（個人情報）を消す');
select ok((select count(*) from notifications n join web_inquiries w on n.link = '/inquiries/' || w.id where w.event_id = 'evt-chatgpt-0001') >= 2, '管理者・PM に通知');
select is((select count(*)::int from notifications n join web_inquiries w on n.link = '/inquiries/' || w.id where w.event_id = 'evt-chatgpt-0001' and n.body like '%架空%'), 0, '通知に氏名を入れない');

-- 経路の分類（推測しない）
select pg_temp.anon();
select pg_temp.recv('iegao_live_' || repeat('L', 43), pg_temp.payload('evt-gemini-0001', '{"landingUrl":"https://career.example.test/a","referrerUrl":"https://gemini.google.com/app"}'));
select pg_temp.recv('iegao_live_' || repeat('L', 43), pg_temp.payload('evt-google-0001', '{"landingUrl":"https://career.example.test/a","referrerUrl":"https://www.google.co.jp/"}'));
select pg_temp.recv('iegao_live_' || repeat('L', 43), pg_temp.payload('evt-direct-0001', '{"landingUrl":"https://career.example.test/a","referrerUrl":null}'));
select pg_temp.recv('iegao_live_' || repeat('L', 43), pg_temp.payload('evt-unknown-001', 'null'));
select pg_temp.recv('iegao_live_' || repeat('L', 43), pg_temp.payload('evt-self-00001', '{"landingUrl":"https://career.example.test/a","referrerUrl":null}', '{"marketing":{"selfReportedChannel":"referral"}}'));
select pg_temp.recv('iegao_live_' || repeat('L', 43), pg_temp.payload('evt-utm-000001', '{"landingUrl":"https://career.example.test/a","referrerUrl":null,"utm":{"source":"newmedia"}}'));
select pg_temp.recv('iegao_live_' || repeat('L', 43), pg_temp.payload('evt-utmai-00001', '{"landingUrl":"https://career.example.test/a","referrerUrl":null,"utm":{"source":"chatgpt.com"}}'));
select set_config('role', 'postgres', true);
select is((select first_channel from web_inquiries where event_id = 'evt-gemini-0001'), 'gemini', 'gemini.google.com は Google 自然検索ではなく Gemini（長い一致を優先）');
select is((select first_channel from web_inquiries where event_id = 'evt-google-0001'), 'google_organic', 'google.co.jp は Google 自然検索');
select is((select first_channel from web_inquiries where event_id = 'evt-direct-0001'), 'direct', '参照元が無ければ直接アクセス（AI に寄せない）');
select is((select first_channel || '/' || first_channel_basis from web_inquiries where event_id = 'evt-unknown-001'), 'unknown/unknown', '流入の記録が無ければ流入元不明');
select is((select first_channel || '/' || first_channel_basis from web_inquiries where event_id = 'evt-self-00001'), 'referral/self_reported', '参照元が無いときだけ本人の申告を使う');
select is((select first_channel from web_inquiries where event_id = 'evt-utm-000001'), 'other', 'マスタに無い utm_source は「その他」');
select is((select first_channel || '/' || first_channel_basis from web_inquiries where event_id = 'evt-utmai-00001'), 'chatgpt/utm', 'utm_source=chatgpt.com は ChatGPT');

-- 同意の扱い：連絡同意が未回答なら「未確認」のまま架電不可
select pg_temp.anon();
select pg_temp.recv('iegao_live_' || repeat('L', 43), pg_temp.payload('evt-noconsent1', 'null', '{"consent":{"contactAgreed":null}}'));
select set_config('role', 'postgres', true);
select is((select c.consent_status::text || '/' || c.callable from web_inquiries w join contacts c on c.id = w.contact_id where w.event_id = 'evt-noconsent1'), 'unknown/false', '連絡同意が未回答なら未確認・架電不可');

-- テストキー：顧客を作らず通知もしない
select pg_temp.anon();
select is(pg_temp.recv('iegao_test_' || repeat('T', 43), pg_temp.payload('evt-test-00001', 'null'))->>'test', 'true', 'テストキーは test=true');
select set_config('role', 'postgres', true);
select is((select contact_id from web_inquiries where event_id = 'evt-test-00001'), null, 'テストでは顧客を作らない');
select is((select count(*)::int from notifications n join web_inquiries w on n.link = '/inquiries/' || w.id where w.event_id = 'evt-test-00001'), 0, 'テストは通知しない');

-- 処理に失敗しても受付箱に残る（データを消さない）
select pg_temp.anon();
select is(pg_temp.recv('iegao_live_' || repeat('L', 43), pg_temp.payload('evt-broken-0001', 'null', '{"customer":{"employmentType":"no_such_type"}}'))->>'status',
  'queued', '処理に失敗したら queued（2xx で返す）');
select set_config('role', 'postgres', true);
select is((select status || '/' || (payload is not null)::text from web_inquiry_inbox where event_id = 'evt-broken-0001'), 'failed/true', '失敗した本文は受付箱に残る');
select is((select count(*)::int from web_inquiries where event_id = 'evt-broken-0001'), 0, '中途半端な問い合わせは作らない');

-- ---------- 権限（3 層目：DB） ----------
select pg_temp.login('caller01@example.test');
select is((select count(*)::int from web_inquiry_inbox), 0, '架電担当は受付箱を見られない');
select throws_ok($$ select inquiry_channel_kpi(current_date - 30, current_date) $$, '42501', null, '架電担当は経路別 KPI を見られない');
select ok(jsonb_array_length(web_inquiry_list('open', null, false, null, null, 50)) >= 1, '架電担当は未割当の問い合わせを一覧で見られる（担当するため）');
-- 期待値（管理用ロールで数える。既にある架空の問い合わせにも左右されないように）
select set_config('role', 'postgres', true);
create temp table expect_kpi as select
  (select count(*)::int from web_inquiries where not is_test and first_channel = 'chatgpt' and received_at >= ((current_date - 30)::timestamp at time zone 'Asia/Tokyo')) chatgpt,
  (select count(*)::int from web_inquiries where not is_test and first_channel = 'unknown' and received_at >= ((current_date - 30)::timestamp at time zone 'Asia/Tokyo')) unknown;
grant select on expect_kpi to authenticated;
select pg_temp.login('exec@example.test');
select is((select count(*)::int from web_inquiries), 0, '経営陣は問い合わせ（個人情報）を見られない');
select is((select (r->>'inquiries')::int from jsonb_array_elements(inquiry_channel_kpi(current_date - 30, current_date)->'rows') r where r->>'channel' = 'chatgpt'), (select chatgpt from expect_kpi),
  '経営陣は経路別 KPI を見られる（ChatGPT 経由の件数が問い合わせと一致）');
select is((select (r->>'inquiries')::int from jsonb_array_elements(inquiry_channel_kpi(current_date - 30, current_date)->'rows') r where r->>'channel' = 'unknown'), (select unknown from expect_kpi),
  '流入元不明は不明のまま数える（AI に含めない）');

-- 経路マスタ
select pg_temp.login('pm@example.test');
select lives_ok($$ select inquiry_channel_upsert('line_official', 'LINE公式', 'social', '{line.me}', '{line}', 200, true) $$, 'PM は経路を追加できる');
select throws_ok($$ select inquiry_channel_upsert('unknown', '流入元不明', 'generative_ai', '{}', '{}', 190, true) $$, '22023', null, '流入元不明を AI に変えることはできない');

select * from finish();
rollback;
