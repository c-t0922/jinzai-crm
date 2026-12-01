-- =====================================================================
-- DM の予約に Google Meet の URL を付けて、ご本人に自動で送る（2026-12-01、社長指示 P2-DM-08）
--  * 予約 → Apps Script が社内カレンダー（【アポ】人材面談）に Meet 付きの予定を作り、URL を返す
--    → CRM が配信と同じ経路（SMS の端末・メール）で、ご本人に URL を送る。
--  * dm_meet_target は「予約済み」かつ「その予約の URL をまだ送っていない」ときだけ送り先を返す（同じ予約に 2 回送らない）。
--  * テスト送信の送り先（社内の人の携帯・メール）は、テストの予約に URL を送るためだけに 7 日間保存する。
-- =====================================================================

alter table dm_recipients add column meet_url text check (meet_url ~ '^https://meet\.google\.com/[a-z]{3}-[a-z]{4}-[a-z]{3}$');
alter table dm_recipients add column meet_sent_slot timestamptz;

alter table dm_test_links add column channel text check (channel in ('email', 'sms'));
alter table dm_test_links add column dest text check (char_length(dest) <= 200);
alter table dm_test_links add column meet_url text check (meet_url ~ '^https://meet\.google\.com/[a-z]{3}-[a-z]{4}-[a-z]{3}$');
alter table dm_test_links add column meet_sent_slot timestamptz;
comment on column dm_test_links.dest is 'テスト送信の送り先（社内の人の携帯・メール）。テストの予約に Meet の URL を送るためだけに使い、7 日で消える';

drop function dm_test_link_create(text);
create function dm_test_link_create(p_last_name text, p_channel text default null, p_dest text default null) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare tok text := translate(encode(extensions.gen_random_bytes(18), 'base64'), '+/', '-_');
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if coalesce(trim(p_last_name), '') = '' or char_length(trim(p_last_name)) > 20 then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;
  if p_channel is not null and p_channel not in ('email', 'sms') then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;
  delete from dm_test_links where expires_at < now();
  insert into dm_test_links(token, last_name, created_by, channel, dest)
  values (tok, trim(p_last_name), app_user_id(), p_channel, case when p_channel is not null then left(trim(p_dest), 200) end);
  perform write_audit('dm.test_send', 'dm_test_link', tok, null);
  return tok;
end $$;
revoke execute on function dm_test_link_create(text, text, text) from public;
grant execute on function dm_test_link_create(text, text, text) to authenticated;

-- 予約の Meet URL を記録し、まだ送っていなければ送り先を返す（専用ページのサーバー処理から呼ぶ）
create or replace function dm_meet_target(p_token text, p_meet_url text, p_slot timestamptz default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r dm_recipients; t dm_test_links; ch text; s jsonb := rule('dm_settings'); ln text;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{20,40}$' then return null; end if;
  if p_meet_url is null or p_meet_url !~ '^https://meet\.google\.com/[a-z]{3}-[a-z]{4}-[a-z]{3}$' then return null; end if;
  select * into r from dm_recipients where token = p_token for update;
  if r.id is null then
    select * into t from dm_test_links where token = p_token and expires_at > now() for update;
    if t.id is null or t.dest is null or p_slot is null then return null; end if;
    if t.meet_url is not distinct from p_meet_url and t.meet_sent_slot is not distinct from p_slot then return null; end if;
    update dm_test_links set meet_url = p_meet_url, meet_sent_slot = p_slot where id = t.id;
    return jsonb_build_object('test', true, 'channel', t.channel, 'phone', case when t.channel = 'sms' then t.dest end,
      'email', case when t.channel = 'email' then t.dest end, 'deviceKey', null, 'lastName', t.last_name, 'slot', p_slot,
      'senderName', s->>'sender_name', 'senderEmail', s->>'sender_email');
  end if;
  if r.booked_slot is null or r.response is distinct from 'call_wanted' then return null; end if;
  if r.meet_url is not distinct from p_meet_url and r.meet_sent_slot is not distinct from r.booked_slot then return null; end if;
  update dm_recipients set meet_url = p_meet_url, meet_sent_slot = r.booked_slot where id = r.id;
  select channel into ch from dm_campaigns where id = r.campaign_id;
  select nullif(trim(c.last_name), '') into ln from contacts c where c.id = r.contact_id and c.deleted_at is null;
  insert into audit_logs(actor_id, action, target_type, target_id, diff)
  values (null, 'dm.meet_send', 'contact', r.contact_id::text, jsonb_build_object('slot', r.booked_slot));
  return jsonb_build_object('test', false, 'channel', ch,
    'phone', case when ch = 'sms' then dm_sms_phone(r.contact_id) end,
    'email', case when ch = 'email' then (select c.email_normalized from contacts c where c.id = r.contact_id and c.deleted_at is null) end,
    'deviceKey', r.device_key, 'lastName', ln, 'slot', r.booked_slot,
    'senderName', s->>'sender_name', 'senderEmail', s->>'sender_email');
end $$;
revoke execute on function dm_meet_target(text, text, timestamptz) from public;
grant execute on function dm_meet_target(text, text, timestamptz) to anon, authenticated;

-- 専用ページ：予約済みなら Meet の URL も返す（その予約で発行したものだけ）
create or replace function dm_reply_view(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r dm_recipients; t dm_test_links; s jsonb := rule('dm_settings'); ln text; exp timestamptz;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{20,40}$' then return null; end if;
  select * into r from dm_recipients where token = p_token;
  if r.id is null then
    -- テスト送信のリンク（社内確認用。開封・予約・反応は記録しない）
    select * into t from dm_test_links where token = p_token and expires_at > now();
    if t.id is null then return null; end if;
    return jsonb_build_object('test', true, 'response', null, 'preferredTime', null, 'lastName', t.last_name, 'bookedSlot', null,
      'careerTiming', null, 'meetUrl', null, 'expiresAt', case when coalesce((rule('dm_booking')->>'valid_days')::int, 14) = 0 then null
        else (((now() at time zone 'Asia/Tokyo')::date + coalesce((rule('dm_booking')->>'valid_days')::int, 14) + 1)::timestamp at time zone 'Asia/Tokyo') end,
      'expired', false, 'slots', dm_booking_slots(null),
      'senderName', s->>'sender_name', 'senderContact', s->>'sender_contact', 'senderAddress', s->>'sender_address');
  end if;
  select nullif(trim(c.last_name), '') into ln from contacts c where c.id = r.contact_id and c.deleted_at is null;
  exp := dm_offer_expires(r);
  return jsonb_build_object('response', r.response, 'preferredTime', r.preferred_time,
    'lastName', ln, 'bookedSlot', r.booked_slot, 'careerTiming', r.career_timing,
    'meetUrl', case when r.booked_slot is not null and r.meet_sent_slot = r.booked_slot then r.meet_url end,
    'expiresAt', exp, 'expired', exp is not null and exp <= now(),
    'slots', case when exp is not null and exp <= now() then '[]'::jsonb else dm_booking_slots(r.booked_slot) end,
    'senderName', s->>'sender_name', 'senderContact', s->>'sender_contact', 'senderAddress', s->>'sender_address');
end $$;
