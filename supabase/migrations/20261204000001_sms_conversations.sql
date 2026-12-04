-- =====================================================================
-- P2-DM-18 スカウトスケバン内で SMS の個別やり取り（2026-12-04 社長指示）
--  * 受信した SMS を全部、お客様ごとの会話として残す（今までは dm_recipients.reply_text に最後の 1 通だけ）。
--  * 画面から個別に返信・追いかけの連絡ができる。送るのは、そのお客様に DM を送った（または返信を受けた）端末。
--  * 個別の送信も端末ごとの 1 日上限（sms_daily_limit_per_device、既定 100）に含める（社長決定：個別を優先、
--    一斉配信はその日の残りの通数だけ）。
--  * 配信停止した人・許諾が無い人・架電禁止の人には送れない。送れるのは 9〜20 時（日本時間）だけ。
--  * 登録のない番号からの SMS は末尾 4 桁だけ残し、返信はできない（読むだけ）。
-- =====================================================================

create table sms_messages (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid references contacts(id) on delete cascade,     -- null＝登録のない番号
  phone_hash text not null,
  phone_tail text check (phone_tail ~ '^[0-9]{4}$'),            -- 登録のない番号の表示用（末尾 4 桁だけ）
  direction text not null check (direction in ('in', 'out')),
  body text not null check (char_length(body) between 1 and 1000),
  device_key text check (char_length(device_key) <= 20),
  status text not null check (status in ('received', 'sending', 'sent', 'failed')),
  external_id text check (char_length(external_id) <= 200),     -- SMSGate のメッセージ ID
  error_code text check (char_length(error_code) <= 40),
  idempotency_key text unique check (char_length(idempotency_key) <= 64),
  sent_by uuid references users(id),
  read_at timestamptz,                                           -- 受信：誰かが会話を開いたら既読
  created_at timestamptz not null default now(),
  check ((direction = 'in') = (status = 'received'))
);
-- 同じ受信通知が 2 回来ても 1 件だけ記録（Webhook の再送）
create unique index sms_messages_in_external_uniq on sms_messages(external_id) where direction = 'in' and external_id is not null;
create index sms_messages_contact_idx on sms_messages(contact_id, created_at desc);
create index sms_messages_phone_idx on sms_messages(phone_hash, created_at desc);
create index sms_messages_unread_idx on sms_messages(created_at desc) where direction = 'in' and read_at is null;
create index sms_messages_out_today_idx on sms_messages(device_key, created_at) where direction = 'out';

alter table sms_messages enable row level security;
-- 読み取り：管理者・PM は全部、架電担当・チームリーダーは自分の担当のお客様だけ。書き込みは関数経由のみ
create policy sms_messages_select on sms_messages for select to authenticated using (
  (select is_manager())
  or (contact_id is not null and exists(select 1 from assignments a where a.contact_id = sms_messages.contact_id and a.released_at is null and a.user_id = (select app_user_id())))
);
revoke insert, update, delete on sms_messages from anon, authenticated;

-- 今日（JST）の SMS 送信件数（端末ごと）：一斉配信＋個別のやり取り
create or replace function dm_sms_sent_today() returns jsonb
language sql stable security definer set search_path = public as $$
  with d0 as (select ((now() at time zone 'Asia/Tokyo')::date)::timestamp at time zone 'Asia/Tokyo' as t)
  select coalesce(jsonb_object_agg(device_key, n), '{}') from (
    select device_key, sum(n)::int n from (
      select device_key, count(*) n from dm_recipients, d0
      where device_key is not null
        and (sent_at >= d0.t or (status = 'sending' and claimed_at >= d0.t))
      group by device_key
      union all
      select device_key, count(*) from sms_messages, d0
      where direction = 'out' and device_key is not null and status in ('sending', 'sent') and created_at >= d0.t
      group by device_key) x
    group by device_key) t
$$;

-- 会話を見られる人か（管理者・PM、または担当の架電担当・チームリーダー）
create or replace function sms_can_view(p_contact uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select is_manager() or (p_contact is not null and (has_role('caller') or has_role('team_leader'))
    and exists(select 1 from assignments a where a.contact_id = p_contact and a.released_at is null and a.user_id = app_user_id()))
$$;
revoke execute on function sms_can_view(uuid) from public, anon;

-- 新しい SMS の通知（管理者・PM と担当者）。同じ会話の未読通知が残っていれば増やさない
create or replace function sms_notify(p_contact uuid, p_link text, p_title text) returns void
language sql security definer set search_path = public as $$
  insert into notifications(user_id, kind, title, body, link)
  select distinct x.user_id, 'sms_message', p_title, null, p_link from (
    select ur.user_id from user_roles ur join users u on u.id = ur.user_id where ur.role in ('admin', 'pm') and u.status = 'active'
    union
    select a.user_id from assignments a join users u on u.id = a.user_id where a.contact_id = p_contact and a.released_at is null and u.status = 'active'
  ) x
  where not exists(select 1 from notifications n where n.user_id = x.user_id and n.link = p_link and n.read_at is null)
$$;
revoke execute on function sms_notify(uuid, text, text) from public, anon, authenticated;

-- SMS の受信（Webhook・未ログイン）。鍵が一致した場合のみ。全メッセージを会話として残し、
-- 「はい」→電話希望・「停止」→配信停止の判定は今まで通り。p_device＝受けた端末、p_external_id＝重複防止
drop function if exists dm_sms_inbound(text, text, text);
create or replace function dm_sms_inbound(p_key text, p_phone text, p_text text, p_device text default null, p_external_id text default null) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare h text := rule('dm_sms_webhook')->>'key_hash'; ph text; r dm_recipients; kind text; t text := left(coalesce(p_text, ''), 1000);
        cid uuid; mid uuid; dev text := nullif(left(coalesce(p_device, ''), 20), ''); ext text := nullif(left(coalesce(p_external_id, ''), 200), '');
        link text;
begin
  if coalesce(h, '') = '' or p_key is null or encode(extensions.digest(p_key, 'sha256'), 'hex') <> h then return 'unauthorized'; end if;
  if p_phone is null or p_phone !~ '^\+81[0-9]{9,10}$' then return 'ignored'; end if;
  if dev is not null and dev !~ '^[A-Za-z0-9_-]{1,20}$' then dev := null; end if;
  if ext is not null and exists(select 1 from sms_messages where direction = 'in' and external_id = ext) then return 'duplicate'; end if;
  ph := phone_hash(p_phone);
  kind := dm_classify_sms_reply(t);
  -- この番号に 60 日以内に送った DM（最新）
  select r2.* into r from dm_recipients r2
  join dm_campaigns m on m.id = r2.campaign_id and m.channel = 'sms'
  join contact_phones p on p.contact_id = r2.contact_id and p.phone_hash = ph
  where r2.status = 'sent' and r2.sent_at > now() - interval '60 days'
  order by r2.sent_at desc limit 1
  for update of r2;
  -- お客様の特定：DM を送った人 → 個別に送った人 → その番号を持つ人が 1 人だけならその人（別人を推測で結び付けない）
  cid := r.contact_id;
  if cid is null then
    select s.contact_id into cid from sms_messages s where s.phone_hash = ph and s.contact_id is not null order by s.created_at desc limit 1;
  end if;
  if cid is null then
    select min(p.contact_id::text)::uuid into cid from contact_phones p join contacts c on c.id = p.contact_id and c.deleted_at is null
    where p.phone_hash = ph having count(distinct p.contact_id) = 1;
  end if;
  if length(t) > 0 then
    insert into sms_messages(contact_id, phone_hash, phone_tail, direction, body, device_key, status, external_id)
    values (cid, ph, case when cid is null then right(p_phone, 4) end, 'in', t, dev, 'received', ext)
    on conflict do nothing
    returning id into mid;
    if mid is null then return 'duplicate'; end if;
  end if;
  link := case when cid is not null then '/messages/' || cid::text when mid is not null then '/messages/n/' || mid::text end;

  if kind = 'opt_out' then
    insert into dm_optouts(phone_hash, source) values (ph, 'sms_reply') on conflict (phone_hash) do nothing;
    if cid is not null then perform dm_optout_contact(cid, 'sms_reply'); end if;
  end if;
  if link is not null then
    perform sms_notify(cid, link, case kind when 'call_wanted' then 'SMSに「電話希望」の返信がありました' when 'opt_out' then 'SMSで「停止」の返信がありました（配信停止にしました）' else 'SMSが届きました' end);
  end if;

  if r.id is null then
    if cid is not null then
      insert into audit_logs(actor_id, action, target_type, target_id, diff)
      values (null, 'sms.inbound', 'contact', cid::text, jsonb_build_object('kind', kind));
    end if;
    return case when cid is null then 'unmatched' else 'message' end;
  end if;
  -- 電話希望・停止の後に来た雑談で上書きしない
  if kind = 'replied' and r.response in ('call_wanted', 'opt_out') then
    update dm_recipients set reply_text = left(t, 300) where id = r.id;
    return 'kept';
  end if;
  update dm_recipients set response = kind, reply_text = left(t, 300), responded_at = now() where id = r.id;
  insert into audit_logs(actor_id, action, target_type, target_id, diff)
  values (null, 'dm.reply', 'contact', r.contact_id::text, jsonb_build_object('response', kind, 'source', 'sms'));
  return kind;
end $$;
revoke execute on function dm_sms_inbound(text, text, text, text, text) from public;
grant execute on function dm_sms_inbound(text, text, text, text, text) to anon, authenticated;

-- 送れるか（送れない理由）。null＝送れる
create or replace function sms_block_reason(p_contact uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when c.id is null or c.deleted_at is not null then 'not_found'
    when exists(select 1 from dm_optouts o where o.contact_id = c.id)
      or exists(select 1 from dm_optouts o join contact_phones p on p.phone_hash = o.phone_hash where p.contact_id = c.id and o.phone_hash is not null) then 'opted_out'
    when c.is_suppressed then 'suppressed'
    when c.consent_status is distinct from 'granted' then 'no_consent'
    when dm_sms_phone(c.id) is null then 'no_phone'
    when not exists(select 1 from sms_messages s where s.contact_id = c.id)
     and not exists(select 1 from dm_recipients r join dm_campaigns m on m.id = r.campaign_id and m.channel = 'sms'
                    where r.contact_id = c.id and r.status = 'sent') then 'never_contacted'
    else null end
  from (select p_contact as id) k left join contacts c on c.id = k.id
$$;
revoke execute on function sms_block_reason(uuid) from public, anon, authenticated;

-- 返信に使う端末：最後に受けた端末 → 最後に送った端末（個別・一斉）→ 先頭の端末。今ある端末の中から選ぶ
create or replace function sms_pick_device(p_contact uuid, p_devices text[]) returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select x.device_key from (
       select s.device_key, s.created_at at_ from sms_messages s where s.contact_id = p_contact and s.device_key is not null and s.status <> 'failed'
       union all
       select r.device_key, r.sent_at from dm_recipients r where r.contact_id = p_contact and r.device_key is not null and r.status = 'sent'
     ) x where x.device_key = any(p_devices) order by x.at_ desc nulls last limit 1),
    p_devices[1])
$$;
revoke execute on function sms_pick_device(uuid, text[]) from public, anon, authenticated;

-- 会話の一覧（新しい順）。p_unread＝未読のある会話だけ
create or replace function sms_threads(p_unread boolean default false, p_limit int default 100) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := app_user_id(); mgr boolean := is_manager(); res jsonb;
begin
  if me is null then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if not mgr and not (has_role('caller') or has_role('team_leader')) then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(t order by t."lastAt" desc), '[]') into res from (
    select g.key as "key", g.contact_id as "contactId",
           coalesce(nullif(c.full_name, ''), case when g.contact_id is null then '登録のない番号（末尾' || g.tail || '）' else '（氏名なし）' end) as "name",
           c.area_pref as "pref", g.last_at as "lastAt", g.unread::int as "unread",
           (select s.body from sms_messages s where s.id = g.last_id) as "lastBody",
           (select s.direction from sms_messages s where s.id = g.last_id) as "lastDirection",
           (select u.name from assignments a join users u on u.id = a.user_id where a.contact_id = g.contact_id and a.released_at is null) as "assignee",
           (g.contact_id is not null and (exists(select 1 from dm_optouts o where o.contact_id = g.contact_id)
             or exists(select 1 from dm_optouts o join contact_phones p on p.phone_hash = o.phone_hash where p.contact_id = g.contact_id))) as "optedOut"
    from (
      select coalesce(s.contact_id::text, 'n/' || (array_agg(s.id order by s.created_at))[1]::text) as key,
             s.contact_id, max(s.phone_tail) as tail, max(s.created_at) as last_at,
             (array_agg(s.id order by s.created_at desc))[1] as last_id,
             count(*) filter (where s.direction = 'in' and s.read_at is null) as unread
      from sms_messages s
      where s.created_at > now() - interval '180 days'
        and (mgr or (s.contact_id is not null and exists(select 1 from assignments a where a.contact_id = s.contact_id and a.released_at is null and a.user_id = me)))
      group by s.contact_id, case when s.contact_id is null then s.phone_hash end
    ) g left join contacts c on c.id = g.contact_id
    where not coalesce(p_unread, false) or g.unread > 0
    order by g.last_at desc
    limit least(greatest(coalesce(p_limit, 100), 1), 300)) t;
  return res;
end $$;
revoke execute on function sms_threads(boolean, int) from public, anon;
grant execute on function sms_threads(boolean, int) to authenticated;

-- 1 人分の会話（個別の SMS と、一斉 DM を送った記録）。登録のない番号は p_message（その番号の 1 通）で開く
create or replace function sms_thread(p_contact uuid default null, p_message uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare ph text; c contacts; msgs jsonb; phone text; tail text;
begin
  if p_contact is null and p_message is null then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;
  if p_contact is null then
    select s.phone_hash, s.phone_tail into ph, tail from sms_messages s where s.id = p_message and s.contact_id is null;
    if ph is null or not is_manager() then return null; end if;
    select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'kind', 'sms', 'direction', s.direction, 'body', s.body, 'status', s.status,
             'at', s.created_at, 'deviceKey', s.device_key, 'readAt', s.read_at) order by s.created_at), '[]')
      into msgs from sms_messages s where s.phone_hash = ph and s.contact_id is null;
    return jsonb_build_object('contactId', null, 'name', '登録のない番号（末尾' || tail || '）', 'phoneMasked', '***-****-' || tail,
      'blockReason', 'unknown_number', 'messages', msgs);
  end if;
  if not sms_can_view(p_contact) then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  select * into c from contacts where id = p_contact and deleted_at is null;
  if c.id is null then return null; end if;
  phone := coalesce(dm_sms_phone(c.id), (select p.phone_e164 from contact_phones p where p.contact_id = c.id order by p.is_primary desc, p.created_at limit 1));
  select coalesce(jsonb_agg(x.j order by x.at_), '[]') into msgs from (
    select s.created_at at_, jsonb_build_object('id', s.id, 'kind', 'sms', 'direction', s.direction, 'body', s.body, 'status', s.status,
             'at', s.created_at, 'deviceKey', s.device_key, 'readAt', s.read_at, 'sentBy', u.name, 'errorCode', s.error_code) j
    from sms_messages s left join users u on u.id = s.sent_by
    where s.contact_id = c.id
    union all
    select r.sent_at, jsonb_build_object('id', r.id, 'kind', 'dm', 'direction', 'out', 'campaign', m.name, 'at', r.sent_at, 'deviceKey', r.device_key,
             'response', r.response, 'bookedSlot', r.booked_slot, 'openedAt', r.opened_at)
    from dm_recipients r join dm_campaigns m on m.id = r.campaign_id and m.channel = 'sms'
    where r.contact_id = c.id and r.status = 'sent'
  ) x;
  return jsonb_build_object('contactId', c.id, 'name', coalesce(nullif(c.full_name, ''), '（氏名なし）'), 'pref', c.area_pref,
    'phoneMasked', case when phone is null then null else '0' || substr(phone, 4, 2) || '-****-' || right(phone, 4) end,
    'blockReason', sms_block_reason(c.id), 'messages', msgs);
end $$;
revoke execute on function sms_thread(uuid, uuid) from public, anon;
grant execute on function sms_thread(uuid, uuid) to authenticated;

-- 会話を開いたら既読にする（その会話の通知も既読に）
create or replace function sms_mark_read(p_contact uuid default null, p_message uuid default null) returns int
language plpgsql security definer set search_path = public as $$
declare n int; ph text;
begin
  if p_contact is not null then
    if not sms_can_view(p_contact) then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
    update sms_messages set read_at = now() where contact_id = p_contact and direction = 'in' and read_at is null;
    get diagnostics n = row_count;
    update notifications set read_at = now() where user_id = app_user_id() and link = '/messages/' || p_contact::text and read_at is null;
  elsif p_message is not null then
    if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
    select phone_hash into ph from sms_messages where id = p_message and contact_id is null;
    update sms_messages set read_at = now() where phone_hash = ph and contact_id is null and direction = 'in' and read_at is null;
    get diagnostics n = row_count;
    update notifications set read_at = now() where user_id = app_user_id() and link = '/messages/n/' || p_message::text and read_at is null;
  else
    return 0;
  end if;
  return n;
end $$;
revoke execute on function sms_mark_read(uuid, uuid) from public, anon;
grant execute on function sms_mark_read(uuid, uuid) to authenticated;

-- 個別送信の取り出し：送れるか・時間帯・端末ごとの 1 日上限を確認し、「送信中」として記録して送り先を返す。
-- 同じ冪等キーで 2 回呼ばれたら 2 通目は送らない（duplicate）
create or replace function sms_send_claim(p_contact uuid, p_body text, p_idem text, p_devices text[]) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s jsonb := rule('dm_settings'); why text; dev text; cap int; used int; phone text; mid uuid; prev sms_messages; hr int;
begin
  if not sms_can_view(p_contact) then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if p_body is null or char_length(btrim(p_body)) = 0 or char_length(p_body) > 1000 then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;
  if p_idem is null or p_idem !~ '^[A-Za-z0-9_-]{8,64}$' then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;
  if p_devices is null or cardinality(p_devices) = 0 or cardinality(p_devices) > 10 then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;
  select * into prev from sms_messages where idempotency_key = p_idem;
  if prev.id is not null then return jsonb_build_object('duplicate', true, 'id', prev.id, 'status', prev.status); end if;
  hr := extract(hour from now() at time zone 'Asia/Tokyo')::int;
  -- 開発環境だけ dm_settings.sms_hours_enforce=false で外せる（本番は必ず有効）
  if coalesce((s->>'sms_hours_enforce')::boolean, true) and (hr < 9 or hr >= 20) then return jsonb_build_object('blocked', 'hours'); end if;
  -- 同じお客様への送信を並べる（二重送信・上限の取り合いを防ぐ）
  perform pg_advisory_xact_lock(hashtext('sms_send'));
  why := sms_block_reason(p_contact);
  if why is not null then return jsonb_build_object('blocked', why); end if;
  dev := sms_pick_device(p_contact, p_devices);
  cap := coalesce((s->>'sms_daily_limit_per_device')::int, 100);
  used := coalesce((dm_sms_sent_today()->>dev)::int, 0);
  if used >= cap then return jsonb_build_object('blocked', 'daily_limit', 'deviceKey', dev, 'used', used, 'cap', cap); end if;
  phone := dm_sms_phone(p_contact);
  insert into sms_messages(contact_id, phone_hash, direction, body, device_key, status, idempotency_key, sent_by)
  values (p_contact, phone_hash(phone), 'out', p_body, left(dev, 20), 'sending', p_idem, app_user_id())
  returning id into mid;
  insert into audit_logs(actor_id, action, target_type, target_id, diff)
  values (app_user_id(), 'sms.send', 'contact', p_contact::text, jsonb_build_object('message', mid, 'device', dev));
  return jsonb_build_object('id', mid, 'phone', phone, 'deviceKey', dev, 'used', used + 1, 'cap', cap);
end $$;
revoke execute on function sms_send_claim(uuid, text, text, text[]) from public, anon;
grant execute on function sms_send_claim(uuid, text, text, text[]) to authenticated;

-- 個別送信の結果（送信中の行だけ更新）
create or replace function sms_send_result(p_id uuid, p_ok boolean, p_external_id text default null, p_error text default null) returns boolean
language plpgsql security definer set search_path = public as $$
declare m sms_messages;
begin
  select * into m from sms_messages where id = p_id and direction = 'out' for update;
  if m.id is null or not sms_can_view(m.contact_id) then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if m.status <> 'sending' then return false; end if;
  update sms_messages set status = case when p_ok then 'sent' else 'failed' end,
    external_id = left(p_external_id, 200), error_code = case when p_ok then null else left(coalesce(p_error, 'unknown'), 40) end
  where id = p_id;
  return true;
end $$;
revoke execute on function sms_send_result(uuid, boolean, text, text) from public, anon;
grant execute on function sms_send_result(uuid, boolean, text, text) to authenticated;
