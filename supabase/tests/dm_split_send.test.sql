-- P2-DM-14 DM を条件に合う全員へ、何日かに分けて送り切る（pgTAP）。前提：pnpm db:reset で架空データ投入済み
-- 社長の受け入れ条件（対象者 N 人 → 100 人送信で残り N-100 → さらに 500 人で配信済み 600・残り N-600 → 全員で 0・配信完了）
begin;
select plan(32);

create or replace function pg_temp.login(p_email text) returns void language plpgsql as $$
declare aid uuid;
begin
  perform set_config('role', 'postgres', true);
  select id into aid from auth.users where email = p_email;
  perform set_config('request.jwt.claims', json_build_object('sub', aid, 'role', 'authenticated', 'aal', 'aal2')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

-- 画面の「追加配信」と同じ：n 人になるまで取り出し→送信成功を記録。実際に送った人数を返す
create or replace function pg_temp.send(p_campaign uuid, p_n int, p_ok boolean default true) returns int language plpgsql as $$
declare left_n int := p_n; got jsonb; total int := 0;
begin
  while left_n > 0 loop
    got := dm_claim_batch(p_campaign, least(left_n, 50))->'items';
    exit when jsonb_array_length(got) = 0;
    perform dm_record_results((select jsonb_agg(jsonb_build_object('id', e->>'id', 'ok', p_ok, 'provider', 'mock',
      'errorCode', case when p_ok then null else 'bad_address' end)) from jsonb_array_elements(got) e));
    total := total + jsonb_array_length(got);
    left_n := left_n - jsonb_array_length(got);
  end loop;
  return total;
end $$;
create or replace function pg_temp.stat(p_campaign uuid, p_key text) returns int language sql as $$
  select (dm_campaign_stats(p_campaign)->0->>p_key)::int
$$;

select pg_temp.login('admin@example.test');
select dm_settings_update('{"sender_name":"テスト社","sender_email":"dm@example.test","sender_address":"東京都千代田区1-1","sender_contact":"03-0000-0000","daily_limit":5000,"resend_interval_days":30}'::jsonb);

-- 東京都・30代（架空データで約 2,700 人）
create temp table f as select '{"op":"and","rules":[{"field":"area_pref","operator":"in","value":["東京都"]},{"field":"age","operator":"gte","value":"30"},{"field":"age","operator":"lte","value":"39"}]}'::jsonb as filter;
grant select on f to authenticated;
create temp table n as select (dm_preview((select filter from f))->>'eligible')::int as eligible;
grant select on n to authenticated;
select ok((select eligible from n) > 1000, '条件に合う送れる人が 1,000 人以上いる（テストの前提）');

create temp table c as select dm_campaign_create('東京・30代', '{姓}様へ', '{姓}様 本文', (select filter from f), 30000) as id;
grant select on c to authenticated;

-- 1. 配信ごとに対象者の総数を保存する
select is((select target_count from dm_campaigns where id = (select id from c)), (select eligible from n), '対象者の総数（条件に合う全員）を保存する');
select is((select count(*)::int from dm_recipients where campaign_id = (select id from c)), (select eligible from n), '対象者全員の配信履歴（未送信）を作る');
select is(pg_temp.stat((select id from c), 'remaining'), (select eligible from n), '送る前は 残り＝対象者数');

-- 受け入れ条件：100 人に送ると 配信済み 100・残り N-100
select is(pg_temp.send((select id from c), 100), 100, '今回 100 人に送る');
select is(pg_temp.stat((select id from c), 'sent'), 100, '配信済みは 100 人');
select is(pg_temp.stat((select id from c), 'remaining'), (select eligible from n) - 100, '残りは 対象者数 − 100');
select is((select status from dm_campaigns where id = (select id from c)), 'ready', '途中なので配信中のまま');

-- 次回は前回の 100 人を除外して、さらに 500 人
create temp table first100 as select contact_id from dm_recipients where campaign_id = (select id from c) and status = 'sent';
grant select on first100 to authenticated;
select is(pg_temp.send((select id from c), 500), 500, '追加で 500 人に送る');
select is(pg_temp.stat((select id from c), 'sent'), 600, '配信済みは 600 人');
select is(pg_temp.stat((select id from c), 'remaining'), (select eligible from n) - 600, '残りは 対象者数 − 600');
select is((select count(*)::int from dm_recipients where campaign_id = (select id from c) and contact_id in (select contact_id from first100) and attempt_count > 1), 0,
  '前回送った 100 人は次の回で取り出されない');

-- 失敗した人は配信済みに含めず、後から再送できる
select is(pg_temp.send((select id from c), 3, false), 3, '3 人は送信に失敗');
select is(pg_temp.stat((select id from c), 'sent'), 600, '失敗した人は配信済みに含めない');
select is(pg_temp.stat((select id from c), 'failed'), 3, '配信失敗の人数が分かる');
select is(pg_temp.stat((select id from c), 'remaining'), (select eligible from n) - 600, '失敗した人は残りに含まれる（再送できる）');

-- 8. DB 側の重複防止（アプリの権限ではそもそも書き込めない。DB の管理者権限でも作れないことを確かめる）
reset role;
select throws_ok($$insert into dm_recipients(campaign_id, contact_id, token)
  select campaign_id, contact_id, 'dup-token-aaaaaaaaaaaaaaaaaaaa' from dm_recipients where campaign_id = (select id from c) and status = 'sent' limit 1$$,
  '23505', null, '同じ配信×同じ人の履歴は 2 行作れない（ユニーク制約）');
select throws_ok($$update dm_recipients set status = 'queued' where campaign_id = (select id from c) and status = 'sent'$$,
  '23514', null, '送信成功の人を未送信に戻せない（DB のトリガー）');
select throws_ok($$update dm_recipients set status = 'sending' where campaign_id = (select id from c) and status = 'sent'$$,
  '23514', null, '送信成功の人を送信中に戻せない（DB のトリガー）');
select pg_temp.login('admin@example.test');

-- 全員に送り切ると 残り 0・配信完了
select is(pg_temp.send((select id from c), 100000), (select eligible from n) - 603, '残り全員に送る');
select is(dm_campaign_retry_failed((select id from c)), 3, '失敗した 3 人を未送信に戻す');
select is(pg_temp.send((select id from c), 100000), 3, '失敗した 3 人に再送');
select is(pg_temp.stat((select id from c), 'sent'), (select eligible from n), '全員に送信成功');
select is(pg_temp.stat((select id from c), 'remaining'), 0, '残りは 0 人');
select is((select status from dm_campaigns where id = (select id from c)), 'done', '配信完了になる');
select is((select count(*)::int from (select contact_id from dm_recipients where campaign_id = (select id from c) and status = 'sent'
  group by contact_id having count(*) > 1) d), 0, '同じ人に同じ配信を 2 回送っていない');
select is((select count(*)::int from dm_recipients where campaign_id = (select id from c) and attempt_count > 1 and error_code is null), 3,
  '2 回取り出されたのは再送した 3 人だけ');

-- 送り切った人は、同じ条件で新しい配信を作っても対象にならない（30 日以内に送った人は除く）
select is((dm_preview((select filter from f))->>'eligible')::int, 0, '送り切った人は 30 日間ほかの配信の対象にならない');

-- 分割配信の前に件数の上限つきで作り、送り終えた配信も、残りの人を対象に追加して続きを送れる
create temp table old as select dm_campaign_create('旧方式 大阪', '{姓}様へ', '{姓}様 本文', '{"op":"and","rules":[{"field":"area_pref","operator":"in","value":["大阪府"]}]}'::jsonb, 20) as id;
grant select on old to authenticated;
select is(pg_temp.send((select id from old), 1000), 20, '旧方式の配信（上限 20 人）を送り切る');
select is((select status from dm_campaigns where id = (select id from old)), 'done', '旧方式の配信は配信完了');
select ok(dm_campaign_extend((select id from old)) > 0, '条件に合う残りの人を対象に追加できる');
select is((select status from dm_campaigns where id = (select id from old)), 'ready', '追加すると配信中に戻り、送った 20 人はそのまま');

select * from finish();
rollback;
