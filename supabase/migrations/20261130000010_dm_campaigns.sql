-- =====================================================================
-- DM（メール）配信 → 反応した人にだけ架電する（2026-11-30、社長指示 P2-DM-01）
--  * 配信は社長判断で「メール＋反応ボタン（無料枠）」。SMS は有料のため対象外。
--  * 対象：利用許諾「許諾済」・架電禁止でない・メールあり・配信停止していない顧客のみ。
--  * 特定電子メール法：送信者名・住所・問い合わせ先・配信停止リンクを本文に必ず付ける（送信者情報が未設定なら送れない）。
--  * 反応（電話希望／今は不要／配信停止）は本人がメール内のリンク先で押す。リンクは推測できないトークン。
--  * 架電の割り当てロジックは変更しない。反応した人は条件ビルダーの「DMの反応」で架電リストに入れる。
--  * 活動履歴は contacts に持たず dm_recipients に記録する（CLAUDE.md 原則5）。
-- =====================================================================

create table dm_campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 1 and 80),
  channel text not null default 'email' check (channel in ('email')),
  subject text not null check (char_length(subject) between 1 and 120),
  body text not null check (char_length(body) between 1 and 4000),
  filter_definition jsonb not null default '{}'::jsonb,
  status text not null default 'ready' check (status in ('ready', 'paused', 'done')),
  target_count integer not null default 0,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger dm_campaigns_updated before update on dm_campaigns for each row execute function set_updated_at();
create index dm_campaigns_created_idx on dm_campaigns(created_at desc);

create table dm_recipients (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references dm_campaigns(id) on delete cascade,
  contact_id uuid not null references contacts(id) on delete cascade,
  token text not null unique,
  status text not null default 'queued' check (status in ('queued', 'sending', 'sent', 'failed', 'skipped')),
  claimed_at timestamptz,
  sent_at timestamptz,
  provider text,
  provider_message_id text,
  error_code text,
  response text check (response in ('call_wanted', 'not_interested', 'opt_out')),
  preferred_time text check (preferred_time in ('weekday_day', 'weekday_evening', 'weekend', 'anytime')),
  responded_at timestamptz,
  created_at timestamptz not null default now(),
  unique (campaign_id, contact_id)
);
create index dm_recipients_contact_idx on dm_recipients(contact_id, responded_at desc);
create index dm_recipients_queue_idx on dm_recipients(campaign_id, status);
create index dm_recipients_sent_idx on dm_recipients(sent_at) where sent_at is not null;
create index dm_recipients_resp_idx on dm_recipients(campaign_id, responded_at desc) where response is not null;

-- 配信停止（メールアドレスのハッシュで管理。顧客が削除・再取り込みされても止まったままにする）
create table dm_optouts (
  id uuid primary key default gen_random_uuid(),
  email_hash text not null unique,
  contact_id uuid references contacts(id) on delete set null,
  source text not null default 'link' check (source in ('link', 'one_click', 'manual')),
  created_at timestamptz not null default now()
);

create or replace function email_hash(p_email text) returns text
language sql immutable as $$
  select encode(extensions.digest(lower(trim(coalesce(p_email, ''))), 'sha256'), 'hex')
$$;

-- 送信者情報・1日の上限（特定電子メール法の表示事項）。管理者・PM が DM 画面で設定する
insert into call_rules(key, value, description) values
  ('dm_settings', '{"sender_name":"","sender_email":"","sender_address":"","sender_contact":"","daily_limit":300,"resend_interval_days":30}',
   'DMメールの送信者情報（特定電子メール法の表示事項）と1日の送信上限')
on conflict (key) do nothing;

-- ---------- RLS ----------
alter table dm_campaigns enable row level security;
alter table dm_recipients enable row level security;
alter table dm_optouts enable row level security;
revoke all on dm_campaigns, dm_recipients, dm_optouts from anon;
create policy dm_campaigns_select on dm_campaigns for select to authenticated using ((select is_manager()));
create policy dm_recipients_select on dm_recipients for select to authenticated using ((select is_manager()));
create policy dm_optouts_select on dm_optouts for select to authenticated using ((select is_manager()));
-- 書き込みは下の RPC（権限チェック付き）からのみ
revoke insert, update, delete, truncate on dm_campaigns, dm_recipients, dm_optouts from authenticated;

-- ---------- 対象者の条件（共通） ----------
-- 許諾済・架電禁止でない・メールあり・配信停止なし・直近 N 日に DM を送っていない・既に反応した人でない
create or replace function dm_eligible_sql(p_interval_days int) returns text
language sql immutable as $$
  select format($q$c.deleted_at is null and c.consent_status = 'granted' and not c.is_suppressed
    and c.email_normalized is not null and c.email_normalized like '%%_@_%%'
    and not exists(select 1 from dm_optouts o where o.email_hash = email_hash(c.email_normalized))
    and not exists(select 1 from dm_recipients r where r.contact_id = c.id
                   and (r.response is not null or (r.status in ('queued', 'sending', 'sent') and r.created_at > now() - make_interval(days => %s))))$q$,
    greatest(coalesce(p_interval_days, 30), 0))
$$;

create or replace function dm_preview(p_filter jsonb) returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
declare res jsonb; s jsonb := rule('dm_settings');
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  execute format($q$
    select jsonb_build_object(
      'matched', count(*),
      'eligible', count(*) filter (where %s),
      'excludedConsent', count(*) filter (where c.consent_status <> 'granted'),
      'excludedSuppressed', count(*) filter (where c.consent_status = 'granted' and c.is_suppressed),
      'excludedNoEmail', count(*) filter (where c.consent_status = 'granted' and not c.is_suppressed
                                          and (c.email_normalized is null or c.email_normalized not like '%%_@_%%')))
    from contacts c where c.deleted_at is null and %s $q$,
    dm_eligible_sql((s->>'resend_interval_days')::int), compile_filter(p_filter)) into res;
  return res || jsonb_build_object('excludedOther', (res->>'matched')::int - (res->>'eligible')::int
    - (res->>'excludedConsent')::int - (res->>'excludedSuppressed')::int - (res->>'excludedNoEmail')::int);
end $$;

-- 配信を作成：条件に合う対象者を「問い合わせが新しい順」に上限件数まで確定させる
create or replace function dm_campaign_create(p_name text, p_subject text, p_body text, p_filter jsonb, p_limit int)
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare uid uuid := require_user(); cid uuid; n int; s jsonb := rule('dm_settings');
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if coalesce(trim(p_name), '') = '' or coalesce(trim(p_subject), '') = '' or coalesce(trim(p_body), '') = ''
     or p_limit is null or p_limit < 1 or p_limit > 10000 then
    raise exception 'VALIDATION_ERROR' using errcode = '22023';
  end if;
  insert into dm_campaigns(name, subject, body, filter_definition, created_by)
  values (trim(p_name), trim(p_subject), p_body, coalesce(p_filter, '{}'), uid) returning id into cid;
  execute format($q$
    insert into dm_recipients(campaign_id, contact_id, token)
    select %L, c.id, translate(encode(extensions.gen_random_bytes(18), 'base64'), '+/', '-_')
    from contacts c where %s and %s
    order by c.first_inquiry_at desc nulls last, c.id
    limit %s $q$, cid, dm_eligible_sql((s->>'resend_interval_days')::int), compile_filter(p_filter), p_limit);
  get diagnostics n = row_count;
  update dm_campaigns set target_count = n, status = case when n = 0 then 'done' else 'ready' end where id = cid;
  perform write_audit('dm.campaign_create', 'dm_campaign', cid::text, jsonb_build_object('targets', n, 'filter', p_filter));
  return cid;
end $$;

create or replace function dm_campaign_set_status(p_campaign uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if p_status not in ('ready', 'paused', 'done') then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;
  update dm_campaigns set status = p_status where id = p_campaign;
  perform write_audit('dm.campaign_status', 'dm_campaign', p_campaign::text, jsonb_build_object('status', p_status));
end $$;

create or replace function dm_settings_update(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if jsonb_typeof(p) <> 'object' or coalesce((p->>'daily_limit')::int, 0) not between 1 and 5000
     or coalesce((p->>'resend_interval_days')::int, -1) not between 0 and 365 then
    raise exception 'VALIDATION_ERROR' using errcode = '22023';
  end if;
  update call_rules set value = jsonb_build_object(
      'sender_name', left(coalesce(p->>'sender_name', ''), 80), 'sender_email', left(coalesce(p->>'sender_email', ''), 200),
      'sender_address', left(coalesce(p->>'sender_address', ''), 200), 'sender_contact', left(coalesce(p->>'sender_contact', ''), 200),
      'daily_limit', (p->>'daily_limit')::int, 'resend_interval_days', (p->>'resend_interval_days')::int),
    updated_by = app_user_id(), updated_at = now()
  where key = 'dm_settings';
  perform write_audit('dm.settings', 'call_rules', 'dm_settings', null);
end $$;

-- 今日（JST）の送信済み件数
create or replace function dm_sent_today() returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from dm_recipients
  where sent_at >= ((now() at time zone 'Asia/Tokyo')::date)::timestamp at time zone 'Asia/Tokyo'
     or (status = 'sending' and claimed_at >= ((now() at time zone 'Asia/Tokyo')::date)::timestamp at time zone 'Asia/Tokyo')
$$;

-- 送信対象を取り出す（1日の上限内）。取り出した行は sending になり、二重送信しない
create or replace function dm_claim_batch(p_campaign uuid, p_limit int) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare s jsonb := rule('dm_settings'); room int; res jsonb; camp dm_campaigns;
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if coalesce(s->>'sender_name', '') = '' or coalesce(s->>'sender_email', '') = '' or coalesce(s->>'sender_address', '') = ''
     or coalesce(s->>'sender_contact', '') = '' then
    raise exception 'SENDER_NOT_SET' using errcode = '22023';
  end if;
  select * into camp from dm_campaigns where id = p_campaign for update;
  if camp.id is null then raise exception 'NOT_FOUND' using errcode = 'P0002'; end if;
  if camp.status <> 'ready' then return jsonb_build_object('items', '[]'::jsonb, 'reason', camp.status); end if;
  room := least(greatest(coalesce(p_limit, 0), 0), 50, greatest((s->>'daily_limit')::int - dm_sent_today(), 0));
  if room = 0 then return jsonb_build_object('items', '[]'::jsonb, 'reason', 'daily_limit'); end if;

  -- 送信直前に再確認：許諾・架電禁止・配信停止・メール（取り出し時点で外れた人は skipped）
  -- 15 分以上「送信中」のまま（処理が途中で止まった）は、二重送信を避けるため再送せず「結果不明」として失敗扱いにする
  update dm_recipients set status = 'failed', error_code = 'unknown_timeout'
  where campaign_id = p_campaign and status = 'sending' and claimed_at < now() - interval '15 minutes';
  update dm_recipients r set status = 'skipped', error_code = 'not_eligible'
  from contacts c
  where r.campaign_id = p_campaign and r.status = 'queued' and c.id = r.contact_id
    and (c.deleted_at is not null or c.consent_status <> 'granted' or c.is_suppressed or c.email_normalized is null
         or exists(select 1 from dm_optouts o where o.email_hash = email_hash(c.email_normalized)));

  with picked as (
    select r.id from dm_recipients r where r.campaign_id = p_campaign and r.status = 'queued'
    order by r.created_at, r.id limit room for update skip locked
  ), upd as (
    update dm_recipients r set status = 'sending', claimed_at = now()
    from picked where r.id = picked.id returning r.id, r.token, r.contact_id
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'token', u.token, 'email', c.email_normalized, 'lastName', c.last_name)), '[]')
  into res from upd u join contacts c on c.id = u.contact_id;

  if jsonb_array_length(res) = 0 and not exists(select 1 from dm_recipients where campaign_id = p_campaign and status in ('queued', 'sending')) then
    update dm_campaigns set status = 'done' where id = p_campaign;
    return jsonb_build_object('items', '[]'::jsonb, 'reason', 'done');
  end if;
  perform write_audit('dm.send_batch', 'dm_campaign', p_campaign::text, jsonb_build_object('count', jsonb_array_length(res)));
  return jsonb_build_object('items', res, 'reason', null);
end $$;

-- 送信結果を記録（sending の行のみ更新＝同じ結果を2回送っても変わらない）
create or replace function dm_record_results(p_results jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if jsonb_typeof(p_results) <> 'array' or jsonb_array_length(p_results) > 100 then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;
  update dm_recipients r set
    status = case when x.ok then 'sent' else 'failed' end,
    sent_at = case when x.ok then now() end,
    provider = left(x.provider, 20), provider_message_id = left(x."messageId", 200), error_code = left(x."errorCode", 40)
  from jsonb_to_recordset(p_results) as x(id uuid, ok boolean, provider text, "messageId" text, "errorCode" text)
  where r.id = x.id and r.status = 'sending';
  get diagnostics n = row_count;
  return n;
end $$;

-- 一覧（件数集計つき）
create or replace function dm_campaign_stats(p_campaign uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare res jsonb;
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(row_to_json(t) order by t."createdAt" desc), '[]') into res from (
    select m.id, m.name, m.subject, m.body, m.status, m.target_count as "targetCount", m.created_at as "createdAt",
           count(r.*) filter (where r.status = 'queued') as queued,
           count(r.*) filter (where r.status = 'sending') as sending,
           count(r.*) filter (where r.status = 'sent') as sent,
           count(r.*) filter (where r.status = 'failed') as failed,
           count(r.*) filter (where r.status = 'skipped') as skipped,
           count(r.*) filter (where r.response = 'call_wanted') as "callWanted",
           count(r.*) filter (where r.response = 'not_interested') as "notInterested",
           count(r.*) filter (where r.response = 'opt_out') as "optOut"
    from dm_campaigns m left join dm_recipients r on r.campaign_id = m.id
    where p_campaign is null or m.id = p_campaign
    group by m.id
    order by m.created_at desc
    limit 100) t;
  return res;
end $$;

-- 反応した人の一覧（電話番号は出さない。架電は架電センターから）
create or replace function dm_responders(p_campaign uuid, p_limit int default 200) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare res jsonb;
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(row_to_json(t)), '[]') into res from (
    select c.id as "contactId", c.full_name as name, c.area_pref as pref, r.response, r.preferred_time as "preferredTime",
           r.responded_at as "respondedAt", c.queue_state as "queueState", c.callable,
           (select u.name from assignments a join users u on u.id = a.user_id where a.contact_id = c.id and a.released_at is null) as "assignee"
    from dm_recipients r join contacts c on c.id = r.contact_id
    where r.campaign_id = p_campaign and r.response is not null
    order by (r.response = 'call_wanted') desc, r.responded_at desc
    limit least(greatest(coalesce(p_limit, 200), 1), 1000)) t;
  return res;
end $$;

-- ---------- 本人の反応（未ログイン・メール内リンクから） ----------
create or replace function dm_reply_view(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r dm_recipients; s jsonb := rule('dm_settings');
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{20,40}$' then return null; end if;
  select * into r from dm_recipients where token = p_token;
  if r.id is null then return null; end if;
  -- 氏名などの個人情報は返さない（リンクが転送されても漏れないように）
  return jsonb_build_object('response', r.response, 'preferredTime', r.preferred_time,
    'senderName', s->>'sender_name', 'senderContact', s->>'sender_contact', 'senderAddress', s->>'sender_address');
end $$;

create or replace function dm_reply_submit(p_token text, p_response text, p_preferred text default null, p_source text default 'link')
returns boolean language plpgsql security definer set search_path = public, extensions as $$
declare r dm_recipients; em text; mgr record;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{20,40}$' then return false; end if;
  if p_response not in ('call_wanted', 'not_interested', 'opt_out') then return false; end if;
  if p_preferred is not null and p_preferred not in ('weekday_day', 'weekday_evening', 'weekend', 'anytime') then p_preferred := null; end if;
  select * into r from dm_recipients where token = p_token for update;
  if r.id is null then return false; end if;
  -- 配信停止後に「電話希望」へ戻すことはできる（本人の意思）。ただし配信停止の記録は残す
  update dm_recipients set response = p_response, preferred_time = case when p_response = 'call_wanted' then p_preferred end,
                           responded_at = now()
  where id = r.id;
  if p_response in ('opt_out', 'not_interested') then
    select email_normalized into em from contacts where id = r.contact_id;
    if em is not null then
      insert into dm_optouts(email_hash, contact_id, source)
      values (email_hash(em), r.contact_id, case when p_source = 'one_click' then 'one_click' else 'link' end)
      on conflict (email_hash) do nothing;
    end if;
  end if;
  -- 電話希望は管理者・PM に通知（初回のみ）
  if p_response = 'call_wanted' and r.response is distinct from 'call_wanted' then
    insert into notifications(user_id, kind, title, body, link)
    select distinct ur.user_id, 'dm_reply', 'DMに「電話で話を聞きたい」の反応がありました', null, '/dm/' || r.campaign_id::text
    from user_roles ur join users u on u.id = ur.user_id
    where ur.role in ('admin', 'pm') and u.status = 'active';
  end if;
  insert into audit_logs(actor_id, action, target_type, target_id, diff)
  values (null, 'dm.reply', 'contact', r.contact_id::text, jsonb_build_object('response', p_response, 'source', p_source));
  return true;
end $$;

revoke execute on function dm_reply_view(text), dm_reply_submit(text, text, text, text) from public;
grant execute on function dm_reply_view(text), dm_reply_submit(text, text, text, text) to anon, authenticated;
revoke execute on function dm_claim_batch(uuid, int), dm_record_results(jsonb), dm_campaign_create(text, text, text, jsonb, int),
  dm_campaign_set_status(uuid, text), dm_settings_update(jsonb), dm_preview(jsonb), dm_campaign_stats(uuid), dm_responders(uuid, int),
  dm_sent_today() from public, anon;
grant execute on function dm_claim_batch(uuid, int), dm_record_results(jsonb), dm_campaign_create(text, text, text, jsonb, int),
  dm_campaign_set_status(uuid, text), dm_settings_update(jsonb), dm_preview(jsonb), dm_campaign_stats(uuid), dm_responders(uuid, int),
  dm_sent_today() to authenticated;

-- ---------- 条件ビルダーに「DMの反応」を追加 ----------
create or replace function compile_filter(f jsonb) returns text
language plpgsql immutable as $$
declare
  parts text[] := '{}'; r jsonb; fld text; opr text; v jsonb; col text; sql text; joiner text;
begin
  if f is null or f = '{}'::jsonb or f = 'null'::jsonb then return 'true'; end if;
  if f ? 'rules' then
    joiner := case lower(coalesce(f->>'op','and')) when 'or' then ' or ' else ' and ' end;
    for r in select * from jsonb_array_elements(f->'rules') loop
      parts := parts || compile_filter(r);
    end loop;
    if array_length(parts, 1) is null then return 'true'; end if;
    return '(' || array_to_string(parts, joiner) || ')';
  end if;

  fld := f->>'field'; opr := f->>'operator'; v := f->'value';
  col := case fld
    when 'first_inquiry_at' then 'c.first_inquiry_at'
    when 'area_pref' then 'c.area_pref'
    when 'gender' then 'coalesce(c.gender, ''unknown'')'
    when 'age' then '(extract(year from current_date)::int - c.birth_year)'
    when 'income_band' then 'coalesce(c.income_band, ''unknown'')'
    when 'employment' then 'coalesce(c.employment_type, ''unknown'')'
    when 'debt_band' then 'coalesce(c.debt_band, ''unknown'')'
    when 'primary_source' then 'c.primary_source'
    when 'call_count' then 'c.call_count'
    when 'last_called_at' then 'c.last_called_at'
    when 'last_call_result' then 'c.last_call_result'
    when 'job_change_intent' then 'c.job_change_intent'
    when 'queue_state' then 'c.queue_state::text'
    when 'consent_status' then 'c.consent_status::text'
    when 'is_suppressed' then 'c.is_suppressed'
    when 'callable' then 'c.callable'
    when 'owner_user_id' then 'c.owner_user_id::text'
    when 'tags' then 'c.tags'
    when 'assigned_user' then '(select a.user_id::text from assignments a where a.contact_id = c.id and a.released_at is null)'
    when 'handled' then '(c.call_count > 0)'
    -- 最新の DM 反応（call_wanted / not_interested / opt_out。DM 未送信・未反応は none）
    when 'dm_response' then '(select coalesce((select r.response from dm_recipients r where r.contact_id = c.id and r.response is not null order by r.responded_at desc limit 1), case when exists(select 1 from dm_recipients r where r.contact_id = c.id and r.status = ''sent'') then ''no_response'' else ''none'' end))'
    else null end;
  if col is null then raise exception 'INVALID_FILTER_FIELD: %', fld using errcode = '22023'; end if;

  sql := case opr
    when 'in' then format('%s = any(%L::text[])', col, (select coalesce(array_agg(x), '{}') from jsonb_array_elements_text(v) x))
    when 'not_in' then format('(%s is null or not (%s = any(%L::text[])))', col, col, (select coalesce(array_agg(x), '{}') from jsonb_array_elements_text(v) x))
    when 'eq' then format('%s = %L', col, v #>> '{}')
    when 'gte' then format('%s >= %L', col, v #>> '{}')
    when 'lte' then format('%s <= %L', col, v #>> '{}')
    when 'between' then format('(%s >= %L and %s < (%L::date + 1))', col, v->>0, col, v->>1)
    when 'older_than_days' then format('(%s is null or %s < now() - make_interval(days => %s))', col, col, (v #>> '{}')::int)
    when 'within_days' then format('%s >= now() - make_interval(days => %s)', col, (v #>> '{}')::int)
    when 'is_null' then format('%s is null', col)
    when 'not_null' then format('%s is not null', col)
    when 'contains_any' then format('%s && %L::text[]', col, (select coalesce(array_agg(x), '{}') from jsonb_array_elements_text(v) x))
    else null end;
  if sql is null then raise exception 'INVALID_FILTER_OPERATOR: %', opr using errcode = '22023'; end if;
  return sql;
end $$;
