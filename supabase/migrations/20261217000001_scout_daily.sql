-- =====================================================================
-- P1-SCOUT-01〜08 朝のスカウトSMS自動配信 → 本日の架電リスト（2026-12-17 社長の統合実装指示書）
--
--  既存の DM 配信（dm_campaigns / dm_recipients・専用ページ /r/[token]・SMS 端末送信・返信の取り込み）を
--  そのまま使い、「毎朝の配信 1 回 = 配信グループ（scout_runs）1 つ = DM 配信 1 つ」として自動で作る。
--   * 配信の設定は call_rules.scout_settings（管理者だけが変更）。初期は自動配信オフ。
--   * 毎朝の対象抽出：未配信・許諾済み・携帯番号あり・配信停止/興味なし/架電禁止でない・同じ電話番号に送っていない人。
--   * 送信は 1 分ごとのジョブ（/api/jobs/scout-tick）が少しずつ行う。送信成功と同時に「本日の架電リスト」に入る。
--   * 専用ページの行動（表示・ボタン・予約）を lp_events に記録し、架電の優先ランク（S/A/B/C）に使う。
--   * 留守電の結果を押すと、専用の SMS を自動で 1 日 1 回だけ送る（sms_messages.kind = 'voicemail'）。
--  ジョブ用の関数は service_role（バッチ専用の鍵）からだけ呼べる（CLAUDE.md 5 章）。
-- =====================================================================

-- ---------- 設定 ----------
insert into call_rules(key, value, description) values ('scout_settings', jsonb_build_object(
  'enabled', false,               -- 自動配信 ON/OFF（管理者が ON にするまで送らない）
  'paused', false,                -- 一時停止（再開できる。止めている間に終了時刻を過ぎた分は未送信として扱う）
  'emergency_stop', false,        -- 緊急停止（自動配信・留守電 SMS・手動の一斉配信をすべて止める）
  'start', '07:00', 'end', '09:00',
  'weekdays', jsonb_build_array(1, 2, 3, 4, 5),
  'daily_count', 150,
  'interval_seconds', 0,          -- 0 = 終了時刻までに均等に送る（自動）
  'filter', null,                 -- 抽出条件（架電リストと同じ形式）
  'templates', '[]'::jsonb,       -- [{id, weight}] パターンと配信割合
  'lp_variant', 1,
  'carry_over', true,             -- 終了時刻までに送れなかった人を翌日の配信に回す
  'reserve_per_device', 0,        -- 留守電 SMS・個別返信のために 1 台ごとに残しておく通数
  'overrides', '[]'::jsonb,       -- 予約配信：[{date:'YYYY-MM-DD', count:N}]（0 = その日は配信しない）
  'call_window', jsonb_build_object('start', '11:00', 'end', '13:00'),
  'rank_rules', jsonb_build_object(
    'multi_visit', 2,
    'S', jsonb_build_array('reply_interview', 'reply_diagnosis', 'form_submit', 'callback'),
    'A', jsonb_build_array('lp_multi', 'diagnosis_done', 'form_start'),
    'B', jsonb_build_array('lp_once', 'diagnosis_start', 'cta_click')),
  'voicemail', jsonb_build_object('enabled', true, 'result_codes', jsonb_build_array('voicemail'),
                                  'use_caller_name', true, 'sender_name', '西島', 'start_hour', 9, 'end_hour', 20,
                                  'templates', '[]'::jsonb),
  'max_sms_per_contact', 5,       -- 顧客ごとの SMS 上限（スカウト＋留守電＋個別の合計・30 日）
  'max_calls_per_contact', 6,     -- 本日の架電で同じ人にかける上限
  'recall_min_hours', 3,          -- 同じ人に続けて架電するまで空ける時間
  'sms_unit_price', 0,            -- 1 通（70 文字）あたりの費用（円）。端末方式は通信プラン次第なので 0
  'app_origin', null),
  '朝のスカウトSMS自動配信・本日の架電の設定（P1-SCOUT）')
on conflict (key) do nothing;

-- ---------- 定型文の用途（DM・スカウト・留守電） ----------
alter table sms_templates add column if not exists purpose text not null default 'dm' check (purpose in ('dm', 'scout', 'voicemail'));
alter table sms_templates drop constraint if exists sms_templates_body_check;
alter table sms_templates add constraint sms_templates_body_check check (char_length(btrim(body)) between 1 and 400);
insert into sms_templates (label, body, sort_order, purpose) values
  ('A 年収UP', E'{姓}様、今より年収を上げたいと思いませんか？無料キャリア相談のご案内です。\n\nIEGAOキャリア\n{URL}', 110, 'scout'),
  ('B キャリア相談', E'{姓}様、今後の働き方やキャリアについて、気軽に相談してみませんか？\n\nIEGAOキャリア\n{URL}', 120, 'scout'),
  ('C 市場価値', E'{姓}様、ご自身の市場価値をご存じですか？無料キャリア面談のご案内です。\n\nIEGAOキャリア\n{URL}', 130, 'scout'),
  ('留守電（標準）', E'IEGAOの{担当者}です😊\n先ほどお電話しましたが、ご不在のためSMSで失礼します！\n\n以前、住宅購入のご相談をいただいた方へ、無料のキャリア相談をご案内中です。\n\n今より年収を上げたい、自分に合う仕事が知りたい方へ✨\nお気軽に番号だけご返信ください！\n\n①ちょっと話を聞いてみたい\n②市場価値診断だけしたい\n③今は興味がない', 210, 'voicemail');

update call_rules set value = jsonb_set(jsonb_set(value, '{templates}',
    (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'weight', 50) order by sort_order), '[]') from sms_templates where purpose = 'scout' and label in ('A 年収UP', 'B キャリア相談'))),
    '{voicemail,templates}', (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'weight', 100)), '[]') from sms_templates where purpose = 'voicemail'))
where key = 'scout_settings';

-- ---------- 配信グループ（毎朝 1 つ） ----------
create table scout_runs (
  id uuid primary key default gen_random_uuid(),
  run_date date not null unique,
  campaign_id uuid unique references dm_campaigns(id) on delete set null,
  status text not null default 'sending' check (status in ('sending', 'done', 'incomplete', 'stopped', 'skipped')),
  planned integer not null default 0,
  carried_in integer not null default 0,
  test_mode boolean not null default false,       -- 実際には送らない（SMS_MODE=mock）。画面に「テスト」と出す
  last_issue text,                                -- 直近の送れなかった理由（daily_limit / paused / no_provider など）
  started_at timestamptz,
  finished_at timestamptz,
  notified_at timestamptz,
  created_at timestamptz not null default now()
);
comment on table scout_runs is '朝のスカウトSMSの配信グループ（1 日 1 つ）。面談・成約は配信日に紐づけて追跡する';

alter table dm_campaigns add column if not exists scout boolean not null default false;

-- ---------- 本日の架電リスト ----------
create table scout_call_items (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references scout_runs(id) on delete cascade,
  list_date date not null,
  contact_id uuid not null references contacts(id) on delete cascade,
  recipient_id uuid references dm_recipients(id) on delete set null,
  added_at timestamptz not null default now(),
  status text not null default 'pending' check (status in ('pending', 'done', 'excluded')),
  call_count integer not null default 0,
  last_called_at timestamptz,
  last_result text,
  excluded_reason text,
  first_lp_notified_at timestamptz,
  unique (run_id, contact_id)
);
create index scout_call_items_date_idx on scout_call_items(list_date, status);
create index scout_call_items_contact_idx on scout_call_items(contact_id, list_date desc);
comment on table scout_call_items is '本日の架電リスト（SMS を送れた人が送信と同時に入る）。LP を見ていない人も全員入る';

-- ---------- 専用ページの行動 ----------
create table lp_events (
  id bigint generated always as identity primary key,
  recipient_id uuid not null references dm_recipients(id) on delete cascade,
  contact_id uuid not null references contacts(id) on delete cascade,
  campaign_id uuid not null,
  event text not null check (event in ('view', 'cta_click', 'diagnosis_start', 'diagnosis_done', 'form_start', 'form_submit')),
  suspected_bot boolean not null default false,
  created_at timestamptz not null default now()
);
create index lp_events_recipient_idx on lp_events(recipient_id, event, created_at desc);
create index lp_events_created_idx on lp_events(created_at desc) where not suspected_bot;
comment on table lp_events is '専用ページでの行動（SMS の開封ではなくページ表示・ボタン）。リンクの先読み・自動アクセスは suspected_bot';

-- ---------- 人材事業の関心（住宅事業のステータスとは別） ----------
create table contact_talent_status (
  contact_id uuid primary key references contacts(id) on delete cascade,
  interest text not null check (interest in ('interview_wanted', 'diagnosis_wanted', 'callback', 'not_interested', 'review')),
  source text not null check (source in ('sms_reply', 'call', 'lp', 'manual')),
  hold_auto boolean not null default false,       -- 人の確認が終わるまで自動の SMS を止める
  last_text text check (char_length(last_text) <= 300),
  updated_at timestamptz not null default now(),
  reviewed_by uuid references users(id),
  reviewed_at timestamptz
);
comment on table contact_talent_status is '人材事業での関心（SMS 返信・架電結果から）。kintone・住宅事業側には影響しない';

-- ---------- 留守電 SMS ----------
alter table sms_messages add column if not exists kind text not null default 'chat' check (kind in ('chat', 'voicemail'));
alter table sms_messages add column if not exists call_log_id uuid;
alter table sms_messages add column if not exists template_id uuid references sms_templates(id) on delete set null;
create unique index if not exists sms_messages_voicemail_day_uniq on sms_messages(contact_id, ((created_at at time zone 'Asia/Tokyo')::date))
  where kind = 'voicemail' and status in ('sending', 'sent');

-- ---------- RLS（読み取りは関数経由。直接の書き込みはさせない） ----------
alter table scout_runs enable row level security;
alter table scout_call_items enable row level security;
alter table lp_events enable row level security;
alter table contact_talent_status enable row level security;
create policy scout_runs_select on scout_runs for select to authenticated using ((select can_call_role()) or (select is_manager()));
create policy scout_items_select on scout_call_items for select to authenticated using ((select can_call_role()) or (select is_manager()));
create policy lp_events_select on lp_events for select to authenticated using ((select is_manager()));
create policy talent_select on contact_talent_status for select to authenticated using ((select can_call_role()) or (select is_manager()));
grant select on scout_runs, scout_call_items, lp_events, contact_talent_status to authenticated;

-- ---------- 架電結果の選択肢を追加（指示書 12 章） ----------
insert into call_result_masters(code, label, category, is_connected, required_fields, optional_fields, auto_action, shortcut_key, sort_order) values
 ('interview_wanted', 'キャリア面談希望',   'progress', true,  '{}', '{hearing,memo,next_call_at}', '{"type":"keep"}', 'a', 85),
 ('diagnosis_wanted', '市場価値診断希望',   'progress', true,  '{}', '{hearing,memo,next_call_at}', '{"type":"keep"}', 's', 86),
 ('in_progress',      '対応中',             'progress', true,  '{}', '{memo,next_call_at}', '{"type":"keep"}', 'd', 87),
 ('not_interested',   '興味なし',           'stop',     true,  '{}', '{memo}', '{"type":"close","block_days":180}', 'f', 105),
 ('sms_stop',         '配信停止',           'stop',     true,  '{}', '{memo}', '{"type":"close"}', 'g', 145),
 ('other',            'その他',             'progress', false, '{memo}', '{next_call_at}', '{"type":"keep"}', 'h', 160)
on conflict (code) do nothing;

-- =====================================================================
-- 共通の小さな関数
-- =====================================================================
create or replace function scout_settings() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(rule('scout_settings'), '{}'::jsonb)
$$;
revoke execute on function scout_settings() from public, anon, authenticated;

create or replace function jst_today() returns date
language sql stable as $$ select (now() at time zone 'Asia/Tokyo')::date $$;

create or replace function phone_masked(p_e164 text) returns text
language sql immutable as $$
  select case when p_e164 ~ '^\+81[0-9]{9,10}$'
    then '0' || substr(p_e164, 4, 2) || '-****-' || right(p_e164, 4) end
$$;

-- 自動の SMS を送らない理由（null = 送ってよい）。配信停止・興味なし・確認待ち・架電禁止・許諾なし
create or replace function scout_contact_block(p_contact uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when c.id is null or c.deleted_at is not null then 'not_found'
    when c.consent_status is distinct from 'granted' then 'no_consent'
    when c.is_suppressed then 'refused'
    when exists(select 1 from dm_optouts o where o.contact_id = c.id)
      or exists(select 1 from dm_optouts o join contact_phones p on p.phone_hash = o.phone_hash where p.contact_id = c.id and o.phone_hash is not null) then 'opted_out'
    when exists(select 1 from contact_talent_status t where t.contact_id = c.id and t.interest = 'not_interested') then 'not_interested'
    when exists(select 1 from dm_recipients r where r.contact_id = c.id and r.response in ('not_interested', 'opt_out')) then 'not_interested'
    when exists(select 1 from contact_talent_status t where t.contact_id = c.id and t.hold_auto) then 'review'
    when not c.has_valid_phone then 'invalid_phone'
    else null end
  from (select p_contact as id) k left join contacts c on c.id = k.id
$$;
revoke execute on function scout_contact_block(uuid) from public, anon, authenticated;

-- 顧客ごとの SMS 送信数（30 日。スカウト・一斉 DM・留守電・個別の合計）
create or replace function scout_sms_count(p_contact uuid) returns int
language sql stable security definer set search_path = public as $$
  select (select count(*) from dm_recipients r join dm_campaigns m on m.id = r.campaign_id and m.channel = 'sms'
          where r.contact_id = p_contact and r.status = 'sent' and r.sent_at > now() - interval '30 days')::int
       + (select count(*) from sms_messages s where s.contact_id = p_contact and s.direction = 'out'
          and s.status in ('sending', 'sent') and s.created_at > now() - interval '30 days')::int
$$;
revoke execute on function scout_sms_count(uuid) from public, anon, authenticated;

-- 毎朝の抽出条件（指示書 5 章）。c = contacts
create or replace function scout_eligible_sql() returns text
language sql immutable as $$
  select $c$c.deleted_at is null and c.consent_status = 'granted' and not c.is_suppressed and c.has_valid_phone
    and c.queue_state not in ('closed', 'appointed') and coalesce(c.job_change_intent, '') <> 'no'
    and dm_name_ok(c.last_name)
    and (c.recall_block_until is null or c.recall_block_until <= now())
    and not exists(select 1 from dm_recipients r join dm_campaigns m on m.id = r.campaign_id and m.channel = 'sms'
                   where r.contact_id = c.id and r.status in ('queued', 'sending', 'sent'))
    and not exists(select 1 from dm_recipients r where r.contact_id = c.id and r.response in ('not_interested', 'opt_out'))
    and not exists(select 1 from sms_messages s where s.contact_id = c.id and s.direction = 'out')
    and not exists(select 1 from dm_optouts o where o.contact_id = c.id)
    and not exists(select 1 from contact_talent_status t where t.contact_id = c.id and (t.interest = 'not_interested' or t.hold_auto))$c$
$$;

-- =====================================================================
-- 設定の読み書き
-- =====================================================================
create or replace function scout_settings_get() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not (can_call_role() or is_manager()) then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  return scout_settings();
end $$;

-- 管理者だけ。本番配信の開始・件数の変更・緊急停止の解除などを操作ログに残す
create or replace function scout_settings_update(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare old jsonb := scout_settings();
begin
  if not is_admin() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if jsonb_typeof(p) <> 'object' or coalesce((p->>'daily_count')::int, -1) not between 0 and 5000
     or coalesce(p->>'start', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or coalesce(p->>'end', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
     or (p->>'start') >= (p->>'end') then
    raise exception 'VALIDATION_ERROR' using errcode = '22023';
  end if;
  update call_rules set value = old || p, updated_by = app_user_id(), updated_at = now() where key = 'scout_settings';
  perform write_audit('scout.settings', 'call_rules', 'scout_settings',
    jsonb_build_object('before', (select jsonb_object_agg(k, old->k) from jsonb_object_keys(p) k where old->k is distinct from p->k),
                       'after', (select jsonb_object_agg(k, p->k) from jsonb_object_keys(p) k where old->k is distinct from p->k)));
end $$;
revoke execute on function scout_settings_update(jsonb) from public, anon;
grant execute on function scout_settings_get(), scout_settings_update(jsonb) to authenticated;

-- 抽出プレビュー（管理者・PM）：今の条件で対象になる人数（上限 5,000 まで数える）
create or replace function scout_preview(p_filter jsonb default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare n int; f jsonb := coalesce(p_filter, scout_settings()->'filter');
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  set local statement_timeout = '20s';
  execute format($q$select count(*) from (select 1 from contacts c where %s and %s
    and exists(select 1 from contact_phones p where p.contact_id = c.id and p.is_valid and p.phone_e164 ~ '^\+81[789]0[0-9]{8}$'
               and not exists(select 1 from dm_optouts o where o.phone_hash = p.phone_hash)) limit 5000) x$q$,
    scout_eligible_sql(), compile_filter(case when jsonb_typeof(f) = 'object' then f else null end)) into n;
  return jsonb_build_object('eligible', n, 'capped', n >= 5000);
end $$;
grant execute on function scout_preview(jsonb) to authenticated;

-- =====================================================================
-- ジョブ（service_role だけ）
-- =====================================================================
create or replace function scout_require_service() returns void
language plpgsql stable as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' and session_user not in ('postgres', 'supabase_admin') then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
end $$;

-- その日の配信グループを作る（無ければ）。対象者を確定し、前日までに送れなかった人を先頭に回す
create or replace function scout_run_ensure(p_date date, p_test boolean) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare s jsonb := scout_settings(); run scout_runs; cnt int; cid uuid; carried uuid[] := '{}'; n int; ov jsonb; f jsonb;
begin
  perform scout_require_service();
  perform pg_advisory_xact_lock(hashtext('scout_run_ensure'));
  select * into run from scout_runs where run_date = p_date;
  if run.id is not null then return to_jsonb(run); end if;

  select o into ov from jsonb_array_elements(coalesce(s->'overrides', '[]')) o where o->>'date' = p_date::text limit 1;
  cnt := least(greatest(coalesce((ov->>'count')::int, (s->>'daily_count')::int, 150), 0), 5000);

  -- 前の配信で送れなかった人（未送信のまま）を締める。繰り越す設定なら今日の対象の先頭に入れる
  with old as (
    update dm_recipients r set status = 'skipped', error_code = 'carried_over'
    from scout_runs o where o.run_date < p_date and o.campaign_id = r.campaign_id and r.status = 'queued'
    returning r.contact_id)
  select coalesce(array_agg(contact_id), '{}') into carried from old;
  update scout_runs set status = case when status = 'sending' then 'incomplete' else status end, finished_at = coalesce(finished_at, now())
  where run_date < p_date and status = 'sending';
  if not coalesce((s->>'carry_over')::boolean, true) then carried := '{}'; end if;

  if cnt = 0 then
    insert into scout_runs(run_date, status, planned, test_mode, finished_at, last_issue)
    values (p_date, 'skipped', 0, p_test, now(), 'override_zero') returning * into run;
    return to_jsonb(run);
  end if;

  insert into dm_campaigns(name, channel, subject, body, filter_definition, status, scout, lp_variant)
  values ('朝のスカウトSMS ' || to_char(p_date, 'MM/DD'), 'sms', 'SMS',
          coalesce((select t.body from sms_templates t where t.id = ((s->'templates'->0)->>'id')::uuid), '{姓}様、無料キャリア相談のご案内です。'),
          coalesce(s->'filter', '{}'), 'ready', true, case when (s->>'lp_variant') in ('1', '2') then (s->>'lp_variant')::smallint else 1 end)
  returning id into cid;

  f := case when jsonb_typeof(s->'filter') = 'object' then s->'filter' else null end;
  execute format($q$
    with cand as (
      select c.id, ph.phone_hash, (c.id = any(%L::uuid[])) as carried, c.first_inquiry_at
      from contacts c
      cross join lateral (
        select p.phone_hash from contact_phones p
        where p.contact_id = c.id and p.is_valid and p.phone_e164 ~ '^\+81[789]0[0-9]{8}$'
          and not exists(select 1 from dm_optouts o where o.phone_hash = p.phone_hash)
        order by p.is_primary desc, p.created_at limit 1) ph
      where %s and (c.id = any(%L::uuid[]) or %s)
        -- 同じ電話番号（重複登録された別の顧客）に SMS を送ったことがあれば送らない
        and not exists(select 1 from contact_phones p2 join dm_recipients r2 on r2.contact_id = p2.contact_id
                       join dm_campaigns m2 on m2.id = r2.campaign_id and m2.channel = 'sms'
                       where p2.phone_hash = ph.phone_hash and r2.status in ('queued', 'sending', 'sent'))
      order by (c.id = any(%L::uuid[])) desc, c.first_inquiry_at desc nulls last, c.id
      limit %s
    ), dedup as (
      select distinct on (phone_hash) * from cand order by phone_hash, carried desc, first_inquiry_at desc nulls last, id
    )
    insert into dm_recipients(campaign_id, contact_id, token)
    select %L, d.id, dm_short_token() from (select * from dedup order by carried desc, first_inquiry_at desc nulls last, id limit %s) d
    on conflict (campaign_id, contact_id) do nothing $q$,
    carried, scout_eligible_sql(), carried, compile_filter(f), carried, cnt * 2 + 20, cid, cnt);
  get diagnostics n = row_count;
  update dm_campaigns set target_count = n, status = case when n = 0 then 'done' else 'ready' end where id = cid;
  insert into scout_runs(run_date, campaign_id, status, planned, carried_in, test_mode, last_issue)
  values (p_date, cid, case when n = 0 then 'done' else 'sending' end, n,
          (select count(*) from dm_recipients r where r.campaign_id = cid and r.contact_id = any(carried)), p_test,
          case when n = 0 then 'no_targets' end)
  returning * into run;
  insert into audit_logs(actor_id, action, target_type, target_id, diff)
  values (null, 'scout.run_create', 'scout_run', run.id::text, jsonb_build_object('date', p_date, 'targets', n, 'carried', run.carried_in, 'test', p_test));
  return to_jsonb(run);
end $$;

-- 送る人を取り出す（端末ごとの 1 日上限から「残しておく通数」を引いた範囲）。送信直前に条件を再確認する
create or replace function scout_claim(p_run uuid, p_devices text[], p_n int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s jsonb := scout_settings(); ds jsonb := rule('dm_settings'); run scout_runs; cap int; reserve int; dev text; room int;
        sent jsonb; res jsonb := '[]'; part jsonb; budget int := least(greatest(coalesce(p_n, 1), 0), 20); total_room int := 0;
        it jsonb; tpl sms_templates; tpls jsonb := coalesce(s->'templates', '[]'); out jsonb := '[]'; max_sms int := coalesce((s->>'max_sms_per_contact')::int, 5);
begin
  perform scout_require_service();
  if coalesce((s->>'emergency_stop')::boolean, false) then return jsonb_build_object('items', '[]'::jsonb, 'reason', 'emergency_stop'); end if;
  if coalesce(ds->>'sender_name', '') = '' then return jsonb_build_object('items', '[]'::jsonb, 'reason', 'sender_not_set'); end if;
  if p_devices is null or cardinality(p_devices) = 0 or cardinality(p_devices) > 10 then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;
  select * into run from scout_runs where id = p_run for update;
  if run.id is null or run.status <> 'sending' or run.campaign_id is null then return jsonb_build_object('items', '[]'::jsonb, 'reason', 'not_sending'); end if;
  update scout_runs set started_at = coalesce(started_at, now()) where id = p_run;

  perform dm_prepare_claim(run.campaign_id, 'sms');
  -- 自動の SMS を止める人（興味なし・確認待ち・送信上限）を外す
  update dm_recipients r set status = 'skipped', error_code = left(coalesce(scout_contact_block(r.contact_id), 'contact_limit'), 40)
  where r.campaign_id = run.campaign_id and r.status = 'queued'
    and (scout_contact_block(r.contact_id) is not null or scout_sms_count(r.contact_id) >= max_sms);

  cap := coalesce((ds->>'sms_daily_limit_per_device')::int, 100);
  reserve := greatest(coalesce((s->>'reserve_per_device')::int, 0), 0);
  sent := dm_sms_sent_today();
  foreach dev in array p_devices loop
    room := greatest(cap - reserve - coalesce((sent->>dev)::int, 0), 0);
    total_room := total_room + room;
    room := least(room, budget);
    continue when room = 0;
    with picked as (
      select r.id from dm_recipients r where r.campaign_id = run.campaign_id and r.status = 'queued'
      order by r.created_at, r.id limit room for update skip locked
    ), upd as (
      update dm_recipients r set status = 'sending', claimed_at = now(), device_key = left(dev, 20), attempt_count = r.attempt_count + 1
      from picked where r.id = picked.id and r.status = 'queued' returning r.id, r.token, r.contact_id
    )
    select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'token', u.token, 'phone', dm_sms_phone(c.id), 'lastName', c.last_name,
                                                 'fullName', c.full_name, 'deviceKey', dev)), '[]')
    into part from upd u join contacts c on c.id = u.contact_id;
    res := res || part;
    budget := budget - jsonb_array_length(part);
  end loop;

  if jsonb_array_length(res) = 0 then
    perform dm_campaign_settle(run.campaign_id);
    if not exists(select 1 from dm_recipients where campaign_id = run.campaign_id and status in ('queued', 'sending')) then
      update scout_runs set status = 'done', finished_at = now(), last_issue = null where id = p_run;
      return jsonb_build_object('items', '[]'::jsonb, 'reason', 'done');
    end if;
    update scout_runs set last_issue = case when total_room = 0 then 'daily_limit' else 'busy' end where id = p_run;
    return jsonb_build_object('items', '[]'::jsonb, 'reason', case when total_room = 0 then 'daily_limit' else 'busy' end);
  end if;

  -- パターン（定型文）の割り当て：配信割合（weight）に対して少ないものから（同じ人は 1 つのパターンだけ）
  for it in select * from jsonb_array_elements(res) loop
    select t.* into tpl from jsonb_array_elements(tpls) w join sms_templates t on t.id = (w->>'id')::uuid
    where coalesce((w->>'weight')::numeric, 0) > 0
    order by ((select count(*) from dm_recipients x where x.campaign_id = run.campaign_id and x.pattern_template_id = t.id
               and x.status in ('sending', 'sent'))::numeric + 1) / (w->>'weight')::numeric, t.sort_order
    limit 1;
    if tpl.id is not null then
      update dm_recipients set pattern_template_id = tpl.id, pattern_label = left(tpl.label, 40), pattern_body = tpl.body, lp_variant = tpl.lp_variant
      where id = (it->>'id')::uuid;
      out := out || (it || jsonb_build_object('body', tpl.body, 'pattern', tpl.label));
    else
      out := out || (it || jsonb_build_object('body', (select body from dm_campaigns where id = run.campaign_id)));
    end if;
  end loop;
  update scout_runs set last_issue = null where id = p_run;
  return jsonb_build_object('items', out, 'reason', null);
end $$;

-- 送信結果（送信中の行だけ）。成功した人はトリガーで本日の架電リストに入る
create or replace function scout_record_results(p_results jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare n int; cid uuid;
begin
  perform scout_require_service();
  if jsonb_typeof(p_results) <> 'array' or jsonb_array_length(p_results) > 100 then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;
  update dm_recipients r set
    status = case when x.ok then 'sent' else 'failed' end,
    sent_at = case when x.ok then now() end,
    provider = left(x.provider, 20), provider_message_id = left(x."messageId", 200), error_code = left(x."errorCode", 40)
  from jsonb_to_recordset(p_results) as x(id uuid, ok boolean, provider text, "messageId" text, "errorCode" text)
  where r.id = x.id and r.status = 'sending';
  get diagnostics n = row_count;
  for cid in select distinct r.campaign_id from dm_recipients r where r.id in (select (e->>'id')::uuid from jsonb_array_elements(p_results) e) loop
    perform dm_campaign_settle(cid);
  end loop;
  return n;
end $$;

-- 送れない理由を記録（端末未設定・時間外など）
create or replace function scout_run_issue(p_run uuid, p_issue text) returns void
language plpgsql security definer set search_path = public as $$
begin
  perform scout_require_service();
  update scout_runs set last_issue = left(p_issue, 40) where id = p_run and status = 'sending';
end $$;

-- 終了時刻を過ぎた：未送信が残っていれば「未完了」にして管理者に件数と理由を通知する（1 回だけ）
create or replace function scout_run_finish(p_run uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare run scout_runs; left_n int; sent_n int; failed_n int; why text;
begin
  perform scout_require_service();
  select * into run from scout_runs where id = p_run for update;
  if run.id is null or run.status <> 'sending' then return to_jsonb(run); end if;
  select count(*) filter (where status in ('queued', 'sending')), count(*) filter (where status = 'sent'), count(*) filter (where status = 'failed')
  into left_n, sent_n, failed_n from dm_recipients where campaign_id = run.campaign_id;
  if left_n = 0 then
    update scout_runs set status = 'done', finished_at = now() where id = p_run returning * into run;
  else
    update scout_runs set status = 'incomplete', finished_at = now() where id = p_run returning * into run;
  end if;
  if run.notified_at is null and (left_n > 0 or failed_n > 0) then
    why := case coalesce(run.last_issue, '')
      when 'daily_limit' then '端末の1日の送信上限に達しました'
      when 'paused' then '一時停止中でした'
      when 'emergency_stop' then '緊急停止中でした'
      when 'no_provider' then 'SMSの送信設定（端末・配信会社）がありません'
      when 'sender_not_set' then '送信者名が設定されていません'
      when 'disabled' then '自動配信がオフになっていました'
      else case when failed_n > 0 then '送信エラーがありました' else '時間内に送りきれませんでした' end end;
    insert into notifications(user_id, kind, title, body, link)
    select distinct ur.user_id, 'scout_incomplete',
      to_char(run.run_date, 'MM/DD') || ' のスカウトSMS：未送信 ' || left_n || '件・失敗 ' || failed_n || '件',
      '原因：' || why || case when left_n > 0 then '。未送信の人は' || case when coalesce((scout_settings()->>'carry_over')::boolean, true) then '次回の配信に回します' else '次回に回しません' end else '' end,
      '/sms'
    from user_roles ur join users u on u.id = ur.user_id where ur.role in ('admin', 'pm') and u.status = 'active';
    update scout_runs set notified_at = now() where id = p_run returning * into run;
  end if;
  return to_jsonb(run);
end $$;

revoke execute on function scout_run_ensure(date, boolean), scout_claim(uuid, text[], int), scout_record_results(jsonb),
  scout_run_issue(uuid, text), scout_run_finish(uuid) from public, anon, authenticated;
grant execute on function scout_run_ensure(date, boolean), scout_claim(uuid, text[], int), scout_record_results(jsonb),
  scout_run_issue(uuid, text), scout_run_finish(uuid), scout_settings(), scout_contact_block(uuid), scout_sms_count(uuid) to service_role;

-- =====================================================================
-- 送信と同時に本日の架電リストへ（指示書 7 章）
-- =====================================================================
create or replace function scout_items_from_send() returns trigger
language plpgsql security definer set search_path = public as $$
declare run scout_runs;
begin
  if new.status = 'sent' and old.status is distinct from 'sent' then
    select * into run from scout_runs where campaign_id = new.campaign_id;
    if run.id is not null then
      insert into scout_call_items(run_id, list_date, contact_id, recipient_id)
      values (run.id, run.run_date, new.contact_id, new.id)
      on conflict (run_id, contact_id) do nothing;
    end if;
  end if;
  return new;
end $$;
create trigger dm_recipients_scout_items after update of status on dm_recipients
  for each row when (new.status = 'sent') execute function scout_items_from_send();

-- 架電結果を本日の架電リストに反映（同じトランザクション）
create or replace function scout_items_from_result() returns trigger
language plpgsql security definer set search_path = public as $$
declare m call_result_masters; dialed boolean;
begin
  select * into m from call_result_masters where code = new.result_code;
  select status <> 'canceled' into dialed from call_logs where id = new.call_log_id and started_at = new.call_started_at;
  update scout_call_items i set
    call_count = i.call_count + case when coalesce(dialed, false) then 1 else 0 end,
    last_called_at = case when coalesce(dialed, false) then now() else i.last_called_at end,
    last_result = new.result_code,
    status = case
      when m.category in ('stop', 'review') then 'excluded'
      when new.result_code in ('appointment', 'interview_wanted', 'diagnosis_wanted', 'connected', 'intent_yes', 'intent_future') then 'done'
      else i.status end,
    excluded_reason = case when m.category in ('stop', 'review') then new.result_code else i.excluded_reason end
  where i.contact_id = new.contact_id and i.status = 'pending' and i.list_date >= jst_today() - 30;

  -- 人材事業の関心（住宅事業側には影響させない）
  if new.result_code in ('interview_wanted', 'diagnosis_wanted', 'not_interested') then
    insert into contact_talent_status(contact_id, interest, source, hold_auto, updated_at)
    values (new.contact_id, new.result_code, 'call', false, now())
    on conflict (contact_id) do update set interest = excluded.interest, source = 'call', hold_auto = false, updated_at = now();
  end if;
  if new.result_code = 'sms_stop' then
    perform dm_optout_contact(new.contact_id, 'call_center');
  end if;
  return new;
end $$;
create trigger call_results_scout_items after insert on call_results for each row execute function scout_items_from_result();

-- =====================================================================
-- 専用ページの行動の記録（未ログイン）。リンクの先読み・送信直後の自動アクセスは数えない
-- =====================================================================
create or replace function lp_track(p_token text, p_event text, p_bot boolean default false) returns boolean
language plpgsql security definer set search_path = public as $$
declare r dm_recipients; bot boolean := coalesce(p_bot, false); first_view boolean;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{10,40}$' then return false; end if;
  if p_event not in ('view', 'cta_click', 'diagnosis_start', 'diagnosis_done', 'form_start', 'form_submit') then return false; end if;
  select * into r from dm_recipients where token = p_token and status = 'sent';
  if r.id is null then return false; end if;
  -- 送信から 15 秒以内の表示は、迷惑メッセージ対策などの自動アクセスとみなす
  if p_event = 'view' and r.sent_at > now() - interval '15 seconds' then bot := true; end if;
  -- 同じ行動の連打・再読み込みは 5 秒以内なら 1 回
  if exists(select 1 from lp_events e where e.recipient_id = r.id and e.event = p_event and e.created_at > now() - interval '5 seconds') then return true; end if;
  first_view := p_event = 'view' and not bot and r.opened_at is null;
  insert into lp_events(recipient_id, contact_id, campaign_id, event, suspected_bot) values (r.id, r.contact_id, r.campaign_id, p_event, bot);
  if p_event = 'view' and not bot then
    update dm_recipients set opened_at = coalesce(opened_at, now()), last_opened_at = now(), open_count = least(open_count + 1, 10000) where id = r.id;
  end if;
  if not bot then perform scout_lp_notify(r, p_event, first_view); end if;
  return true;
end $$;

-- 通知（Phase 2 で中身を入れる。ここでは何もしない）
create or replace function scout_lp_notify(r dm_recipients, p_event text, p_first_view boolean) returns void
language plpgsql security definer set search_path = public as $$ begin return; end $$;
revoke execute on function scout_lp_notify(dm_recipients, text, boolean) from public, anon, authenticated;
revoke execute on function lp_track(text, text, boolean) from public;
grant execute on function lp_track(text, text, boolean) to anon, authenticated;

-- =====================================================================
-- 優先ランク（指示書 10 章。判定条件は scout_settings.rank_rules で変更できる）
-- =====================================================================
create or replace function scout_signals(p_contact uuid, p_recipient uuid) returns text[]
language sql stable security definer set search_path = public as $$
  with r as (select * from dm_recipients where id = p_recipient),
       t as (select * from contact_talent_status where contact_id = p_contact),
       e as (select array_agg(distinct event) ev from lp_events where recipient_id = p_recipient and not suspected_bot),
       m as (select coalesce((scout_settings()->'rank_rules'->>'multi_visit')::int, 2) mv)
  select array_remove(array[
    case when (select interest from t) = 'interview_wanted' then 'reply_interview' end,
    case when (select interest from t) = 'diagnosis_wanted' then 'reply_diagnosis' end,
    case when (select booked_slot from r) is not null or 'form_submit' = any(coalesce((select ev from e), '{}')) then 'form_submit' end,
    case when (select interest from t) = 'callback' or (select response from r) = 'call_wanted' then 'callback' end,
    case when coalesce((select open_count from r), 0) >= (select mv from m) then 'lp_multi' end,
    case when 'diagnosis_done' = any(coalesce((select ev from e), '{}')) then 'diagnosis_done' end,
    case when 'form_start' = any(coalesce((select ev from e), '{}')) then 'form_start' end,
    case when coalesce((select open_count from r), 0) >= 1 then 'lp_once' end,
    case when 'diagnosis_start' = any(coalesce((select ev from e), '{}')) then 'diagnosis_start' end,
    case when 'cta_click' = any(coalesce((select ev from e), '{}')) then 'cta_click' end
  ], null)
$$;

create or replace function scout_rank(p_signals text[]) returns text
language sql stable security definer set search_path = public as $$
  with rr as (select scout_settings()->'rank_rules' j)
  select case
    when exists(select 1 from rr, jsonb_array_elements_text(coalesce(rr.j->'S', '[]')) x where x = any(p_signals)) then 'S'
    when exists(select 1 from rr, jsonb_array_elements_text(coalesce(rr.j->'A', '[]')) x where x = any(p_signals)) then 'A'
    when exists(select 1 from rr, jsonb_array_elements_text(coalesce(rr.j->'B', '[]')) x where x = any(p_signals)) then 'B'
    else 'C' end
$$;
revoke execute on function scout_signals(uuid, uuid), scout_rank(text[]) from public, anon;

-- =====================================================================
-- 本日の架電（一覧と KPI）。p_view：today / backlog / recall / callback / interview / diagnosis / done / excluded / errors
-- =====================================================================
create or replace function scout_today(p_view text default 'today', p_date date default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := app_user_id(); d date := coalesce(p_date, jst_today()); run scout_runs; s jsonb := scout_settings();
        items jsonb; kpi jsonb; counts jsonb; d0 timestamptz;
begin
  if uid is null or not (can_call_role() or is_manager()) then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if p_view not in ('today', 'backlog', 'recall', 'callback', 'interview', 'diagnosis', 'done', 'excluded', 'errors') then
    raise exception 'VALIDATION_ERROR' using errcode = '22023';
  end if;
  select * into run from scout_runs where run_date = d;
  d0 := d::timestamp at time zone 'Asia/Tokyo';

  -- 一覧の元：当日の分＋過去 14 日の分（前日以前の未架電・再架電など）
  with base as (
    select i.*, c.full_name, c.last_name, c.birth_year, c.area_pref, c.area_city, c.employment_type, c.income_band, c.next_call_at,
           c.queue_state, c.call_count as contact_calls, r.sent_at, r.open_count, r.opened_at, r.last_opened_at, r.pattern_label,
           r.booked_slot, r.response, r.provider,
           t.interest, t.hold_auto, t.last_text as talent_text,
           scout_contact_block(i.contact_id) as block,
           (select l.user_id from contact_locks l where l.contact_id = i.contact_id and l.expires_at > now()) as locked_by
    from scout_call_items i
    join contacts c on c.id = i.contact_id
    left join dm_recipients r on r.id = i.recipient_id
    left join contact_talent_status t on t.contact_id = i.contact_id
    where i.list_date between d - 14 and d
  ), v as (
    select b.*, scout_signals(b.contact_id, b.recipient_id) as sig,
      case when b.status = 'excluded' or (b.block is not null and b.block <> 'review') then 'excluded'
           when b.status = 'done' or b.queue_state = 'appointed' then 'done'
           when b.call_count = 0 then 'untouched' else 'recall' end as cstate
    from base b
  ), w as (
    select v.*, scout_rank(v.sig) as rnk,
      coalesce(v.booked_slot, case when v.interest = 'callback' or v.response = 'call_wanted' or v.call_count > 0 then v.next_call_at end) as preferred_at
    from v
  ), filtered as (
    select * from w where case p_view
      when 'today' then list_date = d and cstate <> 'excluded'
      when 'backlog' then list_date < d and cstate = 'untouched'
      when 'recall' then cstate = 'recall'
      when 'callback' then cstate in ('untouched', 'recall') and ('callback' = any(sig) or 'form_submit' = any(sig))
      when 'interview' then interest = 'interview_wanted' or last_result = 'interview_wanted'
      when 'diagnosis' then interest = 'diagnosis_wanted' or last_result = 'diagnosis_wanted'
      when 'done' then cstate = 'done'
      when 'excluded' then cstate = 'excluded'
      else false end
  )
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', f.id, 'contactId', f.contact_id, 'listDate', f.list_date, 'rank', case when f.cstate = 'excluded' then 'X' else f.rnk end,
      'signals', f.sig, 'name', f.full_name, 'phone', phone_masked(dm_sms_phone(f.contact_id)),
      'age', case when f.birth_year between 1900 and 2100 then extract(year from now() at time zone 'Asia/Tokyo')::int - f.birth_year end,
      'area', nullif(concat_ws(' ', f.area_pref, f.area_city), ''), 'employment', f.employment_type, 'incomeBand', f.income_band,
      'sentAt', f.sent_at, 'openCount', coalesce(f.open_count, 0), 'firstOpenedAt', f.opened_at, 'lastOpenedAt', f.last_opened_at,
      'reply', coalesce((select s.body from sms_messages s where s.contact_id = f.contact_id and s.direction = 'in'
                         and s.created_at >= coalesce(f.sent_at, f.added_at) order by s.created_at desc limit 1), f.talent_text),
      'interest', f.interest, 'review', coalesce(f.hold_auto, false), 'callState', f.cstate, 'callCount', f.call_count,
      'lastResult', f.last_result, 'lastCalledAt', f.last_called_at, 'nextCallAt', f.next_call_at, 'preferredAt', f.preferred_at,
      'handler', (select u.name from users u where u.id = coalesce(f.locked_by,
                   (select r2.user_id from call_results r2 where r2.contact_id = f.contact_id and r2.saved_at >= f.added_at order by r2.saved_at desc limit 1))),
      'lockedByOther', f.locked_by is not null and f.locked_by <> uid,
      'memo', (select r3.memo from call_results r3 where r3.contact_id = f.contact_id and r3.memo is not null order by r3.saved_at desc limit 1),
      'pattern', f.pattern_label, 'excludedReason', coalesce(f.excluded_reason, f.block), 'test', f.provider = 'mock',
      'voicemailSms', (select s.status from sms_messages s where s.contact_id = f.contact_id and s.kind = 'voicemail' order by s.created_at desc limit 1))
    order by (f.preferred_at is not null and f.preferred_at <= now() + interval '15 minutes') desc,
             case f.rnk when 'S' then 1 when 'A' then 2 when 'B' then 3 else 4 end, f.preferred_at nulls last,
             f.last_opened_at desc nulls last, f.sent_at nulls last), '[]')
  into items from filtered f;

  if p_view = 'errors' then
    select coalesce(jsonb_agg(jsonb_build_object('id', r.id, 'contactId', r.contact_id, 'name', c.full_name, 'phone', phone_masked(dm_sms_phone(c.id)),
             'status', r.status, 'error', r.error_code, 'attempts', r.attempt_count, 'at', coalesce(r.claimed_at, r.created_at))
             order by r.claimed_at desc nulls last), '[]')
    into items from dm_recipients r join contacts c on c.id = r.contact_id
    where r.campaign_id = run.campaign_id and (r.status = 'failed' or (r.status = 'skipped' and r.error_code is distinct from 'carried_over'));
  end if;

  -- 画面上部の数字（指示書 11 章）。分母が無いものは null（未計測）
  with it as (select i.*, scout_contact_block(i.contact_id) as block from scout_call_items i where i.list_date = d),
       rc as (select r.* from dm_recipients r where r.campaign_id = run.campaign_id)
  select jsonb_build_object(
    'planned', coalesce(run.planned, 0) + 0, 'dailyCount', coalesce((s->>'daily_count')::int, 150),
    'sent', (select count(*) from rc where status = 'sent'),
    'failed', (select count(*) from rc where status = 'failed'),
    'queued', (select count(*) from rc where status in ('queued', 'sending')),
    'skipped', (select count(*) from rc where status = 'skipped' and error_code is distinct from 'carried_over'),
    'lpVisitors', (select count(*) from rc where status = 'sent' and opened_at is not null),
    'replied', (select count(distinct s.contact_id) from sms_messages s join it on it.contact_id = s.contact_id
                where s.direction = 'in' and s.created_at >= d0),
    'targets', (select count(*) from it where it.status <> 'excluded' and (it.block is null or it.block = 'review')),
    'called', (select count(*) from it where it.call_count > 0),
    'notCalled', (select count(*) from it where it.call_count = 0 and it.status = 'pending' and (it.block is null or it.block = 'review')),
    'connected', (select count(distinct r.contact_id) from call_results r join it on it.contact_id = r.contact_id
                  where r.call_started_at >= d0 and r.is_connected),
    'voicemail', (select count(*) from call_results r join it on it.contact_id = r.contact_id
                  where r.call_started_at >= d0 and r.result_code = 'voicemail'),
    'voicemailSms', (select count(*) from sms_messages s join it on it.contact_id = s.contact_id
                     where s.kind = 'voicemail' and s.status = 'sent' and s.created_at >= d0),
    'appointments', (select count(*) from appointments a join it on it.contact_id = a.contact_id where a.created_at >= d0),
    'testMode', coalesce(run.test_mode, false)) into kpi;

  select jsonb_build_object(
    'today', (select count(*) from scout_call_items i where i.list_date = d and i.status <> 'excluded' and coalesce(scout_contact_block(i.contact_id), 'review') = 'review'),
    'backlog', (select count(*) from scout_call_items i where i.list_date between d - 14 and d - 1 and i.status = 'pending' and i.call_count = 0
                and coalesce(scout_contact_block(i.contact_id), 'review') = 'review'),
    'recall', (select count(*) from scout_call_items i where i.list_date between d - 14 and d and i.status = 'pending' and i.call_count > 0
               and coalesce(scout_contact_block(i.contact_id), 'review') = 'review'),
    'interview', (select count(*) from scout_call_items i join contact_talent_status t on t.contact_id = i.contact_id where i.list_date between d - 14 and d and t.interest = 'interview_wanted'),
    'diagnosis', (select count(*) from scout_call_items i join contact_talent_status t on t.contact_id = i.contact_id where i.list_date between d - 14 and d and t.interest = 'diagnosis_wanted'),
    'errors', (select count(*) from dm_recipients r where r.campaign_id = run.campaign_id and (r.status = 'failed' or (r.status = 'skipped' and r.error_code is distinct from 'carried_over'))))
  into counts;

  return jsonb_build_object('date', d, 'run', case when run.id is null then null else to_jsonb(run) end, 'items', items, 'kpi', kpi, 'counts', counts,
    'settings', jsonb_build_object('enabled', coalesce((s->>'enabled')::boolean, false), 'paused', coalesce((s->>'paused')::boolean, false),
      'emergencyStop', coalesce((s->>'emergency_stop')::boolean, false), 'start', s->>'start', 'end', s->>'end',
      'callWindow', s->'call_window', 'weekdays', s->'weekdays'));
end $$;
grant execute on function scout_today(text, date) to authenticated;

-- 架電センターで「次の顧客」を本日の架電の順番で取る（自動発信はしない）。同じ人への短時間の連続架電・上限回数を防ぐ
create or replace function cc_next_scout(p_skip uuid default null, p_view text default 'today') returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := require_user(); data jsonb; it jsonb; cid uuid; exp timestamptz; s jsonb := scout_settings();
        min_h int := coalesce((s->>'recall_min_hours')::int, 3); max_c int := coalesce((s->>'max_calls_per_contact')::int, 6);
begin
  if not can_call_role() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  delete from contact_locks where user_id = uid;
  data := scout_today(case when p_view in ('today', 'backlog', 'recall', 'callback', 'interview', 'diagnosis') then p_view else 'today' end, null);
  for it in select * from jsonb_array_elements(data->'items') loop
    cid := (it->>'contactId')::uuid;
    continue when p_skip is not null and cid = p_skip;
    continue when (it->>'lockedByOther')::boolean;
    continue when it->>'callState' not in ('untouched', 'recall');
    continue when (it->>'callCount')::int >= max_c;
    continue when (it->>'lastCalledAt') is not null and (it->>'lastCalledAt')::timestamptz > now() - make_interval(hours => min_h);
    continue when (it->>'nextCallAt') is not null and (it->>'nextCallAt')::timestamptz > now() + interval '15 minutes'
                  and (it->>'callCount')::int > 0;
    exp := try_lock(cid, uid);
    if exp is not null then
      return jsonb_build_object('contact', cc_contact_card(cid), 'lockExpiresAt', exp);
    end if;
  end loop;
  return jsonb_build_object('contact', null);
end $$;
grant execute on function cc_next_scout(uuid, text) to authenticated;

-- 本日の架電（過去 30 日の配信分）の人は、架電できる人が開ける・SMS を送れる（担当制なし・2 人共通）
create or replace function can_view_contact(p_contact uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select is_manager()
      or exists(select 1 from assignments a where a.contact_id = p_contact and a.released_at is null
                and (a.user_id = app_user_id() or a.user_id = any(led_member_ids())))
      or exists(select 1 from appointments ap where ap.contact_id = p_contact
                and (ap.advisor_user_id = app_user_id() or ap.booked_by = app_user_id()))
      or (cc_shared_queue() and can_call_role() and exists(select 1 from cc_pool(app_user_id()) p where p.contact_id = p_contact))
      or (can_call_role() and exists(select 1 from scout_call_items i where i.contact_id = p_contact and i.list_date >= jst_today() - 30))
$$;

create or replace function sms_can_view(p_contact uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select is_manager() or (p_contact is not null and (has_role('caller') or has_role('team_leader'))
    and (exists(select 1 from assignments a where a.contact_id = p_contact and a.released_at is null and a.user_id = app_user_id())
         or exists(select 1 from scout_call_items i where i.contact_id = p_contact and i.list_date >= jst_today() - 30)))
$$;

-- =====================================================================
-- 留守電 SMS（指示書 13 章）：実際に架電して「留守電」を登録したときだけ、1 日 1 回
-- =====================================================================
create or replace function vm_sms_claim(p_contact uuid, p_call_log uuid, p_body text, p_idem text, p_devices text[], p_template uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := require_user(); s jsonb := scout_settings(); vm jsonb := coalesce(scout_settings()->'voicemail', '{}'); ds jsonb := rule('dm_settings');
        why text; dev text; cap int; used int; phone text; mid uuid; prev sms_messages; hr int; codes text[];
begin
  if not can_call_role() or not can_view_contact(p_contact) then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if p_body is null or char_length(btrim(p_body)) = 0 or char_length(p_body) > 1000 then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;
  if p_idem is null or p_idem !~ '^[A-Za-z0-9_-]{8,64}$' then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;
  if p_devices is null or cardinality(p_devices) = 0 or cardinality(p_devices) > 10 then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;
  select * into prev from sms_messages where idempotency_key = p_idem;
  if prev.id is not null then return jsonb_build_object('duplicate', true, 'id', prev.id, 'status', prev.status); end if;
  if coalesce((s->>'emergency_stop')::boolean, false) then return jsonb_build_object('blocked', 'emergency_stop'); end if;
  if not coalesce((vm->>'enabled')::boolean, true) then return jsonb_build_object('blocked', 'disabled'); end if;
  select coalesce(array_agg(x), '{voicemail}') into codes from jsonb_array_elements_text(coalesce(vm->'result_codes', '["voicemail"]')) x;
  -- 実際の架電履歴（発信した通話）に、留守電の結果が付いていること
  if not exists(select 1 from call_logs l join call_results r on r.call_log_id = l.id
                where l.id = p_call_log and l.contact_id = p_contact and l.status <> 'canceled' and r.result_code = any(codes)
                  and l.started_at > now() - interval '6 hours') then
    return jsonb_build_object('blocked', 'no_call');
  end if;
  hr := extract(hour from now() at time zone 'Asia/Tokyo')::int;
  if coalesce((ds->>'sms_hours_enforce')::boolean, true)
     and (hr < coalesce((vm->>'start_hour')::int, 9) or hr >= coalesce((vm->>'end_hour')::int, 20)) then
    return jsonb_build_object('blocked', 'hours');
  end if;
  perform pg_advisory_xact_lock(hashtext('sms_send'));
  why := scout_contact_block(p_contact);
  if why is not null then return jsonb_build_object('blocked', why); end if;
  if dm_sms_phone(p_contact) is null then return jsonb_build_object('blocked', 'no_phone'); end if;
  if exists(select 1 from sms_messages m where m.contact_id = p_contact and m.kind = 'voicemail' and m.status in ('sending', 'sent')
            and (m.created_at at time zone 'Asia/Tokyo')::date = jst_today()) then
    return jsonb_build_object('blocked', 'already_today');
  end if;
  if scout_sms_count(p_contact) >= coalesce((s->>'max_sms_per_contact')::int, 5) then return jsonb_build_object('blocked', 'contact_limit'); end if;
  dev := sms_pick_device(p_contact, p_devices);
  cap := coalesce((ds->>'sms_daily_limit_per_device')::int, 100);
  used := coalesce((dm_sms_sent_today()->>dev)::int, 0);
  if used >= cap then return jsonb_build_object('blocked', 'daily_limit'); end if;
  phone := dm_sms_phone(p_contact);
  insert into sms_messages(contact_id, phone_hash, direction, body, device_key, status, idempotency_key, sent_by, kind, call_log_id, template_id)
  values (p_contact, phone_hash(phone), 'out', p_body, left(dev, 20), 'sending', p_idem, uid, 'voicemail', p_call_log,
          (select t.id from sms_templates t where t.id = p_template))
  returning id into mid;
  insert into audit_logs(actor_id, action, target_type, target_id, diff)
  values (uid, 'sms.voicemail', 'contact', p_contact::text, jsonb_build_object('message', mid, 'device', dev, 'call', p_call_log));
  return jsonb_build_object('id', mid, 'phone', phone, 'deviceKey', dev);
end $$;
revoke execute on function vm_sms_claim(uuid, uuid, text, text, text[], uuid) from public, anon;
grant execute on function vm_sms_claim(uuid, uuid, text, text, text[], uuid) to authenticated;

-- 一斉配信（手動）も緊急停止中は送らない
create or replace function scout_emergency_stopped() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((scout_settings()->>'emergency_stop')::boolean, false)
$$;
grant execute on function scout_emergency_stopped() to authenticated;

-- =====================================================================
-- メニュー：保存済みの並びがあれば「本日の架電」をホームのすぐ下に入れる
-- =====================================================================
do $$
declare v jsonb; g jsonb; out jsonb := '[]'; items jsonb; x jsonb;
begin
  select value into v from call_rules where key = 'nav_layout';
  if v is null or jsonb_typeof(v) <> 'array' or jsonb_array_length(v) = 0 or v::text like '%"/today"%' then return; end if;
  for g in select * from jsonb_array_elements(v) loop
    if g->'items' ? '/dashboard' then
      items := '[]';
      for x in select * from jsonb_array_elements(g->'items') loop
        items := items || jsonb_build_array(x);
        if x = '"/dashboard"'::jsonb then items := items || '["/today"]'::jsonb; end if;
      end loop;
      g := jsonb_set(g, '{items}', items);
    end if;
    out := out || jsonb_build_array(g);
  end loop;
  update call_rules set value = out where key = 'nav_layout';
end $$;

-- 停止・再開のスイッチ。止める（緊急停止・一時停止）は管理者と PM、始める・再開・解除は管理者だけ（指示書 23 章）
create or replace function scout_set_flag(p_flag text, p_value boolean) returns void
language plpgsql security definer set search_path = public as $$
declare stop_side boolean;
begin
  if p_flag not in ('enabled', 'paused', 'emergency_stop') or p_value is null then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;
  stop_side := (p_flag = 'enabled' and not p_value) or (p_flag in ('paused', 'emergency_stop') and p_value);
  if not (is_admin() or (stop_side and is_manager())) then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  update call_rules set value = jsonb_set(value, array[p_flag], to_jsonb(p_value)), updated_by = app_user_id(), updated_at = now()
  where key = 'scout_settings';
  perform write_audit('scout.' || p_flag, 'call_rules', 'scout_settings', jsonb_build_object('value', p_value));
end $$;
revoke execute on function scout_set_flag(text, boolean) from public, anon;
grant execute on function scout_set_flag(text, boolean) to authenticated;

-- ---------- 配信日別の成果・ABテスト（SMS管理画面・分析） ----------
-- 1 回の朝の配信（run）ごとに：送信・失敗・LPを見た人・返信・停止・架電・接続・アポ・面談実施。
-- 結果は「その配信で送った後」に起きたものだけを数える（前の配信の成果を混ぜない）。管理者・PM のみ。
create or replace function scout_run_stats(p_from date, p_to date) returns jsonb
language plpgsql stable security definer set search_path = public set statement_timeout = '20s' as $$
declare v jsonb;
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  with runs as (
    select r.* from scout_runs r where r.run_date between p_from and least(p_to, p_from + 400) order by r.run_date desc limit 400
  ), rec as (
    select r.id run_id, d.id rid, d.contact_id, d.status, d.sent_at, d.opened_at, d.open_count, d.responded_at, d.response,
           d.pattern_template_id, coalesce(d.pattern_label, '（文面なし）') pattern_label, d.error_code
    from runs r join dm_recipients d on d.campaign_id = r.campaign_id
  ), res as (
    select x.rid,
      bool_or(cr.id is not null) called,
      bool_or(cr.is_connected) connected,
      bool_or(cr.result_code = 'voicemail') voicemail,
      bool_or(cr.result_code in ('appointment', 'interview_wanted')) appointment
    from rec x left join call_results cr on cr.contact_id = x.contact_id and cr.saved_at >= x.sent_at
    where x.status = 'sent' group by x.rid
  ), ap as (
    select x.rid, bool_or(a.status = 'done') interviewed, bool_or(a.id is not null) booked
    from rec x join appointments a on a.contact_id = x.contact_id and a.created_at >= x.sent_at
    where x.status = 'sent' group by x.rid
  ), j as (
    select x.*, coalesce(res.called, false) called, coalesce(res.connected, false) connected, coalesce(res.voicemail, false) voicemail,
           coalesce(res.appointment, false) or coalesce(ap.booked, false) appointment, coalesce(ap.interviewed, false) interviewed
    from rec x left join res on res.rid = x.rid left join ap on ap.rid = x.rid
  ), agg as (
    select run_id, pattern_template_id, pattern_label,
      count(*) filter (where status = 'sent') sent,
      count(*) filter (where status = 'failed') failed,
      count(*) filter (where status = 'skipped') skipped,
      count(*) filter (where status in ('queued', 'sending')) queued,
      count(*) filter (where status = 'sent' and opened_at is not null) lp,
      count(*) filter (where status = 'sent' and open_count >= 2) lp_multi,
      count(*) filter (where status = 'sent' and responded_at is not null and response <> 'opt_out') replies,
      count(*) filter (where status = 'sent' and response = 'opt_out') opt_out,
      count(*) filter (where called) called,
      count(*) filter (where connected) connected,
      count(*) filter (where voicemail) voicemail,
      count(*) filter (where appointment) appointments,
      count(*) filter (where interviewed) interviews
    from j group by run_id, pattern_template_id, pattern_label
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'runId', r.id, 'date', r.run_date, 'status', r.status, 'testMode', r.test_mode, 'planned', r.planned, 'carriedIn', r.carried_in,
    'issue', r.last_issue, 'startedAt', r.started_at, 'finishedAt', r.finished_at,
    'patterns', coalesce((select jsonb_agg(jsonb_build_object(
        'templateId', a.pattern_template_id, 'label', a.pattern_label, 'sent', a.sent, 'failed', a.failed, 'skipped', a.skipped, 'queued', a.queued,
        'lp', a.lp, 'lpMulti', a.lp_multi, 'replies', a.replies, 'optOut', a.opt_out, 'called', a.called, 'connected', a.connected,
        'voicemail', a.voicemail, 'appointments', a.appointments, 'interviews', a.interviews) order by a.pattern_label)
      from agg a where a.run_id = r.id), '[]'::jsonb)
  ) order by r.run_date desc), '[]'::jsonb) into v
  from runs r;
  return v;
end $$;
revoke all on function scout_run_stats(date, date) from public, anon;
grant execute on function scout_run_stats(date, date) to authenticated;

-- 朝の自動配信・留守電の文面は、自動で大勢に届くので変更・削除はシステム管理者だけ（画面・API・DB の 3 層で確認）
drop policy if exists sms_templates_manage on sms_templates;
create policy sms_templates_manage on sms_templates for all to authenticated
  using ((select is_manager()) and (purpose = 'dm' or (select is_admin())))
  with check ((select is_manager()) and (purpose = 'dm' or (select is_admin())));
