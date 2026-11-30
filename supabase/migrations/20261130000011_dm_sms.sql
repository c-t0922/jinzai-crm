-- =====================================================================
-- DM を SMS でも送る（2026-11-30、社長指示 P2-DM-02）
--  * 社長の Android 2 台から各 1 日 100 通。無料の SMS ゲートウェイアプリ（SMSGate／android-sms-gateway、クラウドモード）経由。
--  * 除外条件はメールと同じ（許諾済のみ・架電禁止・配信停止・30 日以内に送付済み・反応済み）＋携帯番号があること。
--  * 「停止」と返信 → 配信停止。「はい」等 → 電話希望。それ以外の返信 → 「返信あり（要確認）」。
--  * 返信の受け取り（Webhook）は推測できない鍵で守る。鍵のハッシュだけを DB に保存する。
-- =====================================================================

alter table dm_campaigns drop constraint dm_campaigns_channel_check;
alter table dm_campaigns add constraint dm_campaigns_channel_check check (channel in ('email', 'sms'));

alter table dm_recipients add column device_key text;
alter table dm_recipients add column reply_text text check (char_length(reply_text) <= 300);
alter table dm_recipients drop constraint dm_recipients_response_check;
alter table dm_recipients add constraint dm_recipients_response_check check (response in ('call_wanted', 'not_interested', 'opt_out', 'replied'));
create index dm_recipients_device_sent_idx on dm_recipients(device_key, sent_at) where device_key is not null;

-- 配信停止は電話番号（ハッシュ）でも管理する
alter table dm_optouts alter column email_hash drop not null;
alter table dm_optouts add column phone_hash text unique;
alter table dm_optouts add constraint dm_optouts_key_check check (email_hash is not null or phone_hash is not null);
alter table dm_optouts drop constraint dm_optouts_source_check;
alter table dm_optouts add constraint dm_optouts_source_check check (source in ('link', 'one_click', 'manual', 'sms_reply'));

update call_rules set value = value || '{"sms_daily_limit_per_device":100,"sms_interval_seconds":30}'::jsonb where key = 'dm_settings';
insert into call_rules(key, value, description) values ('dm_sms_webhook', '{"key_hash":""}', 'SMS 返信受け取り用の鍵（ハッシュのみ）')
on conflict (key) do nothing;

-- 携帯番号（SMS の宛先）：有効・携帯（070/080/090）・配信停止していない番号のうち主番号を優先
create or replace function dm_sms_phone(p_contact uuid) returns text
language sql stable security definer set search_path = public as $$
  select p.phone_e164 from contact_phones p
  where p.contact_id = p_contact and p.is_valid and p.phone_e164 ~ '^\+81[789]0[0-9]{8}$'
    and not exists(select 1 from dm_optouts o where o.phone_hash = p.phone_hash)
  order by p.is_primary desc, p.created_at
  limit 1
$$;
revoke execute on function dm_sms_phone(uuid) from public, anon, authenticated;

drop function dm_eligible_sql(int);
create or replace function dm_eligible_sql(p_interval_days int, p_channel text default 'email') returns text
language sql immutable as $$
  select format($q$c.deleted_at is null and c.consent_status = 'granted' and not c.is_suppressed and %s
    and not exists(select 1 from dm_recipients r where r.contact_id = c.id
                   and (r.response is not null or (r.status in ('queued', 'sending', 'sent') and r.created_at > now() - make_interval(days => %s))))$q$,
    case when p_channel = 'sms' then
      $c$exists(select 1 from contact_phones p where p.contact_id = c.id and p.is_valid and p.phone_e164 ~ '^\+81[789]0[0-9]{8}$'
                and not exists(select 1 from dm_optouts o where o.phone_hash = p.phone_hash))$c$
    else
      $c$c.email_normalized is not null and c.email_normalized like '%%_@_%%'
         and not exists(select 1 from dm_optouts o where o.email_hash = email_hash(c.email_normalized))$c$
    end,
    greatest(coalesce(p_interval_days, 30), 0))
$$;

drop function dm_preview(jsonb);
create or replace function dm_preview(p_filter jsonb, p_channel text default 'email') returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
declare res jsonb; s jsonb := rule('dm_settings');
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if p_channel not in ('email', 'sms') then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;
  execute format($q$
    select jsonb_build_object(
      'matched', count(*),
      'eligible', count(*) filter (where %s),
      'excludedConsent', count(*) filter (where c.consent_status <> 'granted'),
      'excludedSuppressed', count(*) filter (where c.consent_status = 'granted' and c.is_suppressed),
      'excludedNoEmail', count(*) filter (where c.consent_status = 'granted' and not c.is_suppressed and not (%s)))
    from contacts c where c.deleted_at is null and %s $q$,
    dm_eligible_sql((s->>'resend_interval_days')::int, p_channel),
    case when p_channel = 'sms'
      then $c$exists(select 1 from contact_phones p where p.contact_id = c.id and p.is_valid and p.phone_e164 ~ '^\+81[789]0[0-9]{8}$')$c$
      else $c$coalesce(c.email_normalized like '%%_@_%%', false)$c$ end,
    compile_filter(p_filter)) into res;
  return res || jsonb_build_object('excludedOther', (res->>'matched')::int - (res->>'eligible')::int
    - (res->>'excludedConsent')::int - (res->>'excludedSuppressed')::int - (res->>'excludedNoEmail')::int);
end $$;

drop function dm_campaign_create(text, text, text, jsonb, int);
create or replace function dm_campaign_create(p_name text, p_subject text, p_body text, p_filter jsonb, p_limit int, p_channel text default 'email')
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare uid uuid := require_user(); cid uuid; n int; s jsonb := rule('dm_settings');
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if coalesce(trim(p_name), '') = '' or coalesce(trim(p_body), '') = '' or p_channel not in ('email', 'sms')
     or (p_channel = 'email' and coalesce(trim(p_subject), '') = '')
     or (p_channel = 'sms' and char_length(p_body) > 300)
     or p_limit is null or p_limit < 1 or p_limit > 10000 then
    raise exception 'VALIDATION_ERROR' using errcode = '22023';
  end if;
  insert into dm_campaigns(name, channel, subject, body, filter_definition, created_by)
  values (trim(p_name), p_channel, coalesce(nullif(trim(p_subject), ''), 'SMS'), p_body, coalesce(p_filter, '{}'), uid) returning id into cid;
  execute format($q$
    insert into dm_recipients(campaign_id, contact_id, token)
    select %L, c.id, translate(encode(extensions.gen_random_bytes(18), 'base64'), '+/', '-_')
    from contacts c where %s and %s
    order by c.first_inquiry_at desc nulls last, c.id
    limit %s $q$, cid, dm_eligible_sql((s->>'resend_interval_days')::int, p_channel), compile_filter(p_filter), p_limit);
  get diagnostics n = row_count;
  update dm_campaigns set target_count = n, status = case when n = 0 then 'done' else 'ready' end where id = cid;
  perform write_audit('dm.campaign_create', 'dm_campaign', cid::text, jsonb_build_object('targets', n, 'channel', p_channel, 'filter', p_filter));
  return cid;
end $$;

create or replace function dm_settings_update(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare cur jsonb := coalesce(rule('dm_settings'), '{}'); sms_cap int; sms_gap int;
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  -- SMS の項目が無い保存（古い画面）では現在の値を保つ
  sms_cap := coalesce((p->>'sms_daily_limit_per_device')::int, (cur->>'sms_daily_limit_per_device')::int, 100);
  sms_gap := coalesce((p->>'sms_interval_seconds')::int, (cur->>'sms_interval_seconds')::int, 30);
  if jsonb_typeof(p) <> 'object' or coalesce((p->>'daily_limit')::int, 0) not between 1 and 5000
     or coalesce((p->>'resend_interval_days')::int, -1) not between 0 and 365
     or sms_cap not between 1 and 500 or sms_gap not between 5 and 600 then
    raise exception 'VALIDATION_ERROR' using errcode = '22023';
  end if;
  update call_rules set value = jsonb_build_object(
      'sender_name', left(coalesce(p->>'sender_name', ''), 80), 'sender_email', left(coalesce(p->>'sender_email', ''), 200),
      'sender_address', left(coalesce(p->>'sender_address', ''), 200), 'sender_contact', left(coalesce(p->>'sender_contact', ''), 200),
      'daily_limit', (p->>'daily_limit')::int, 'resend_interval_days', (p->>'resend_interval_days')::int,
      'sms_daily_limit_per_device', sms_cap, 'sms_interval_seconds', sms_gap),
    updated_by = app_user_id(), updated_at = now()
  where key = 'dm_settings';
  perform write_audit('dm.settings', 'call_rules', 'dm_settings', null);
end $$;

-- 今日（JST）のメール送信件数（SMS は端末ごとに別集計）
create or replace function dm_sent_today() returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from dm_recipients r join dm_campaigns m on m.id = r.campaign_id and m.channel = 'email'
  where r.sent_at >= ((now() at time zone 'Asia/Tokyo')::date)::timestamp at time zone 'Asia/Tokyo'
     or (r.status = 'sending' and r.claimed_at >= ((now() at time zone 'Asia/Tokyo')::date)::timestamp at time zone 'Asia/Tokyo')
$$;

-- 今日（JST）の SMS 送信件数（端末ごと）
create or replace function dm_sms_sent_today() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_object_agg(device_key, n), '{}') from (
    select device_key, count(*)::int n from dm_recipients
    where device_key is not null
      and (sent_at >= ((now() at time zone 'Asia/Tokyo')::date)::timestamp at time zone 'Asia/Tokyo'
           or (status = 'sending' and claimed_at >= ((now() at time zone 'Asia/Tokyo')::date)::timestamp at time zone 'Asia/Tokyo'))
    group by device_key) t
$$;

-- メールの取り出しは SMS の配信では使えないようにする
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
  if camp.channel <> 'email' then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;
  if camp.status <> 'ready' then return jsonb_build_object('items', '[]'::jsonb, 'reason', camp.status); end if;
  room := least(greatest(coalesce(p_limit, 0), 0), 50, greatest((s->>'daily_limit')::int - dm_sent_today(), 0));
  if room = 0 then return jsonb_build_object('items', '[]'::jsonb, 'reason', 'daily_limit'); end if;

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

-- SMS の送信対象を取り出す：端末ごとの 1 日上限内で、1 回の呼び出しにつき端末ごと p_per_call 件まで
create or replace function dm_claim_sms_batch(p_campaign uuid, p_devices text[], p_per_call int default 1) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s jsonb := rule('dm_settings'); camp dm_campaigns; cap int; dev text; room int; sent jsonb; res jsonb := '[]'; part jsonb; total_room int := 0;
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if coalesce(s->>'sender_name', '') = '' or coalesce(s->>'sender_address', '') = '' or coalesce(s->>'sender_contact', '') = '' then
    raise exception 'SENDER_NOT_SET' using errcode = '22023';
  end if;
  if p_devices is null or cardinality(p_devices) = 0 or cardinality(p_devices) > 10 then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;
  select * into camp from dm_campaigns where id = p_campaign for update;
  if camp.id is null then raise exception 'NOT_FOUND' using errcode = 'P0002'; end if;
  if camp.channel <> 'sms' then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;
  if camp.status <> 'ready' then return jsonb_build_object('items', '[]'::jsonb, 'reason', camp.status); end if;

  update dm_recipients set status = 'failed', error_code = 'unknown_timeout'
  where campaign_id = p_campaign and status = 'sending' and claimed_at < now() - interval '15 minutes';
  -- 送信直前の再確認（許諾・架電禁止・携帯番号・配信停止）
  update dm_recipients r set status = 'skipped', error_code = 'not_eligible'
  from contacts c
  where r.campaign_id = p_campaign and r.status = 'queued' and c.id = r.contact_id
    and (c.deleted_at is not null or c.consent_status <> 'granted' or c.is_suppressed or dm_sms_phone(c.id) is null);

  cap := coalesce((s->>'sms_daily_limit_per_device')::int, 100);
  sent := dm_sms_sent_today();
  foreach dev in array p_devices loop
    room := least(greatest(cap - coalesce((sent->>dev)::int, 0), 0), greatest(least(coalesce(p_per_call, 1), 10), 0));
    total_room := total_room + room;
    continue when room = 0;
    with picked as (
      select r.id from dm_recipients r where r.campaign_id = p_campaign and r.status = 'queued'
      order by r.created_at, r.id limit room for update skip locked
    ), upd as (
      update dm_recipients r set status = 'sending', claimed_at = now(), device_key = left(dev, 20)
      from picked where r.id = picked.id returning r.id, r.token, r.contact_id
    )
    select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'token', u.token, 'phone', dm_sms_phone(c.id), 'lastName', c.last_name, 'deviceKey', dev)), '[]')
    into part from upd u join contacts c on c.id = u.contact_id;
    res := res || part;
  end loop;

  if jsonb_array_length(res) = 0 then
    if not exists(select 1 from dm_recipients where campaign_id = p_campaign and status in ('queued', 'sending')) then
      update dm_campaigns set status = 'done' where id = p_campaign;
      return jsonb_build_object('items', '[]'::jsonb, 'reason', 'done');
    end if;
    if total_room = 0 then return jsonb_build_object('items', '[]'::jsonb, 'reason', 'daily_limit'); end if;
  end if;
  perform write_audit('dm.send_batch', 'dm_campaign', p_campaign::text, jsonb_build_object('count', jsonb_array_length(res), 'channel', 'sms'));
  return jsonb_build_object('items', res, 'reason', null);
end $$;

create or replace function dm_campaign_stats(p_campaign uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare res jsonb;
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(row_to_json(t) order by t."createdAt" desc), '[]') into res from (
    select m.id, m.name, m.channel, m.subject, m.body, m.status, m.target_count as "targetCount", m.created_at as "createdAt",
           count(r.*) filter (where r.status = 'queued') as queued,
           count(r.*) filter (where r.status = 'sending') as sending,
           count(r.*) filter (where r.status = 'sent') as sent,
           count(r.*) filter (where r.status = 'failed') as failed,
           count(r.*) filter (where r.status = 'skipped') as skipped,
           count(r.*) filter (where r.response = 'call_wanted') as "callWanted",
           count(r.*) filter (where r.response = 'replied') as replied,
           count(r.*) filter (where r.response = 'not_interested') as "notInterested",
           count(r.*) filter (where r.response = 'opt_out') as "optOut"
    from dm_campaigns m left join dm_recipients r on r.campaign_id = m.id
    where p_campaign is null or m.id = p_campaign
    group by m.id
    order by m.created_at desc
    limit 100) t;
  return res;
end $$;

create or replace function dm_responders(p_campaign uuid, p_limit int default 200) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare res jsonb;
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(row_to_json(t)), '[]') into res from (
    select c.id as "contactId", c.full_name as name, c.area_pref as pref, r.response, r.preferred_time as "preferredTime",
           r.reply_text as "replyText", r.responded_at as "respondedAt", c.queue_state as "queueState", c.callable,
           (select u.name from assignments a join users u on u.id = a.user_id where a.contact_id = c.id and a.released_at is null) as "assignee"
    from dm_recipients r join contacts c on c.id = r.contact_id
    where r.campaign_id = p_campaign and r.response is not null
    order by (r.response in ('call_wanted', 'replied')) desc, r.responded_at desc
    limit least(greatest(coalesce(p_limit, 200), 1), 1000)) t;
  return res;
end $$;

-- 返信の判定から使う：配信停止をメール・電話番号の両方で記録
create or replace function dm_optout_contact(p_contact uuid, p_source text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare em text;
begin
  select email_normalized into em from contacts where id = p_contact;
  if em is not null then
    insert into dm_optouts(email_hash, contact_id, source) values (email_hash(em), p_contact, p_source) on conflict (email_hash) do nothing;
  end if;
  insert into dm_optouts(phone_hash, contact_id, source)
  select p.phone_hash, p_contact, p_source from contact_phones p where p.contact_id = p_contact
  on conflict (phone_hash) do nothing;
end $$;
revoke execute on function dm_optout_contact(uuid, text) from public, anon, authenticated;

create or replace function dm_notify_managers(p_campaign uuid, p_title text) returns void
language sql security definer set search_path = public as $$
  insert into notifications(user_id, kind, title, body, link)
  select distinct ur.user_id, 'dm_reply', p_title, null, '/dm/' || p_campaign::text
  from user_roles ur join users u on u.id = ur.user_id
  where ur.role in ('admin', 'pm') and u.status = 'active'
$$;
revoke execute on function dm_notify_managers(uuid, text) from public, anon, authenticated;

create or replace function dm_reply_submit(p_token text, p_response text, p_preferred text default null, p_source text default 'link')
returns boolean language plpgsql security definer set search_path = public, extensions as $$
declare r dm_recipients;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{20,40}$' then return false; end if;
  if p_response not in ('call_wanted', 'not_interested', 'opt_out') then return false; end if;
  if p_preferred is not null and p_preferred not in ('weekday_day', 'weekday_evening', 'weekend', 'anytime') then p_preferred := null; end if;
  select * into r from dm_recipients where token = p_token for update;
  if r.id is null then return false; end if;
  update dm_recipients set response = p_response, preferred_time = case when p_response = 'call_wanted' then p_preferred end,
                           responded_at = now()
  where id = r.id;
  if p_response in ('opt_out', 'not_interested') then
    perform dm_optout_contact(r.contact_id, case when p_source = 'one_click' then 'one_click' else 'link' end);
  end if;
  if p_response = 'call_wanted' and r.response is distinct from 'call_wanted' then
    perform dm_notify_managers(r.campaign_id, 'DMに「電話で話を聞きたい」の反応がありました');
  end if;
  insert into audit_logs(actor_id, action, target_type, target_id, diff)
  values (null, 'dm.reply', 'contact', r.contact_id::text, jsonb_build_object('response', p_response, 'source', p_source));
  return true;
end $$;

-- SMS 返信の判定（純粋関数・テスト対象）
create or replace function dm_classify_sms_reply(p_text text) returns text
language sql immutable as $$
  select case
    when p_text ~* '(停止|ていし|テイシ|配信|やめ|止め|不要|いらない|要らない|結構|迷惑|stop)' then 'opt_out'
    when btrim(p_text, E' \t\r\n　。！!') ~* '^(はい|ハイ|ﾊｲ|希望|お願い|おねがい|1|１|yes|ok|電話)' then 'call_wanted'
    else 'replied' end
$$;

-- 返信の受け取り鍵を登録（管理者が「返信の受け取りを設定」を押したとき）
create or replace function dm_sms_webhook_set(p_key_hash text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if p_key_hash !~ '^[0-9a-f]{64}$' then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;
  update call_rules set value = jsonb_build_object('key_hash', p_key_hash, 'set_at', now()), updated_by = app_user_id(), updated_at = now()
  where key = 'dm_sms_webhook';
  perform write_audit('dm.sms_webhook', 'call_rules', 'dm_sms_webhook', null);
end $$;

-- SMS の返信を記録（Webhook・未ログイン）。鍵が一致した場合のみ。
create or replace function dm_sms_inbound(p_key text, p_phone text, p_text text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare h text := rule('dm_sms_webhook')->>'key_hash'; ph text; r dm_recipients; kind text; t text := left(coalesce(p_text, ''), 300);
begin
  if coalesce(h, '') = '' or p_key is null or encode(extensions.digest(p_key, 'sha256'), 'hex') <> h then return 'unauthorized'; end if;
  if p_phone is null or p_phone !~ '^\+81[0-9]{9,10}$' then return 'ignored'; end if;
  ph := phone_hash(p_phone);
  kind := dm_classify_sms_reply(t);
  -- この番号に 60 日以内に送った SMS（最新）
  select r2.* into r from dm_recipients r2
  join dm_campaigns m on m.id = r2.campaign_id and m.channel = 'sms'
  join contact_phones p on p.contact_id = r2.contact_id and p.phone_hash = ph
  where r2.status = 'sent' and r2.sent_at > now() - interval '60 days'
  order by r2.sent_at desc limit 1
  for update of r2;
  if r.id is null then
    -- 送った覚えのない番号でも「停止」は記録する（安全側）
    if kind = 'opt_out' then
      insert into dm_optouts(phone_hash, source) values (ph, 'sms_reply') on conflict (phone_hash) do nothing;
    end if;
    return 'unmatched';
  end if;
  -- 電話希望・停止の後に来た雑談で上書きしない
  if kind = 'replied' and r.response in ('call_wanted', 'opt_out') then
    update dm_recipients set reply_text = t where id = r.id;
    return 'kept';
  end if;
  update dm_recipients set response = kind, reply_text = t, responded_at = now() where id = r.id;
  if kind = 'opt_out' then
    perform dm_optout_contact(r.contact_id, 'sms_reply');
  elsif r.response is distinct from kind then
    perform dm_notify_managers(r.campaign_id, case kind when 'call_wanted' then 'SMSに「電話希望」の返信がありました' else 'SMSに返信がありました（内容の確認が必要です）' end);
  end if;
  insert into audit_logs(actor_id, action, target_type, target_id, diff)
  values (null, 'dm.reply', 'contact', r.contact_id::text, jsonb_build_object('response', kind, 'source', 'sms'));
  return kind;
end $$;

-- 送信結果の記録（端末も記録）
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

revoke execute on function dm_preview(jsonb, text), dm_campaign_create(text, text, text, jsonb, int, text), dm_claim_sms_batch(uuid, text[], int),
  dm_sms_sent_today(), dm_sms_webhook_set(text), dm_sms_inbound(text, text, text), dm_classify_sms_reply(text) from public, anon;
grant execute on function dm_preview(jsonb, text), dm_campaign_create(text, text, text, jsonb, int, text), dm_claim_sms_batch(uuid, text[], int),
  dm_sms_sent_today(), dm_sms_webhook_set(text), dm_classify_sms_reply(text) to authenticated;
-- Webhook（未ログイン）からは鍵つきの記録だけ呼べる
grant execute on function dm_sms_inbound(text, text, text) to anon, authenticated;
