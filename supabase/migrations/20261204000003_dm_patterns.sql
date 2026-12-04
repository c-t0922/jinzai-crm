-- =====================================================================
-- P2-DM-20 1 つの配信の中で、文面を A・B…のパターンに分けて送る（2026-12-04 社長指示）
--  * 送信欄で SMS の定型文（P2-DM-19）からパターンを選ぶ。2 つ以上選ぶと、そのパターンで送った人数が少ないものから順に割り当てる（半分ずつ）。
--  * 定型文ごとに専用ページ（LP①・LP②）を決められる。パターンで送った人は、そのパターンの専用ページを見る。
--  * 送った文面・パターン名・専用ページは人ごとに残す（定型文をあとで直しても集計が変わらない）。
--  * パターン別の反応（送信・開いた・予約/電話希望・返信・停止）を配信の詳細に出す。
-- =====================================================================
alter table sms_templates add column lp_variant smallint check (lp_variant in (1, 2));
comment on column sms_templates.lp_variant is 'この定型文で送った人に見せる専用ページ（1=LP①、2=LP②、null=配信の設定）';
update sms_templates set lp_variant = 1 where label like 'A（LP①）%';
update sms_templates set lp_variant = 2 where label like 'B（LP②）%';

alter table dm_recipients add column pattern_template_id uuid references sms_templates(id) on delete set null;
alter table dm_recipients add column pattern_label text;
alter table dm_recipients add column pattern_body text;
alter table dm_recipients add column lp_variant smallint check (lp_variant in (1, 2));
comment on column dm_recipients.pattern_label is '送ったパターン（定型文の名前。送った時点の写し）。null＝配信の本文で送った';
create index dm_recipients_pattern_idx on dm_recipients(campaign_id, pattern_template_id) where pattern_template_id is not null;

-- 送信：パターンを選べるようにする（引数を 1 つ増やすので、古い形は消す）
drop function if exists dm_claim_sms_batch(uuid, text[], int, int);
create or replace function dm_claim_sms_batch(p_campaign uuid, p_devices text[], p_per_call int default 1, p_max int default null, p_templates uuid[] default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s jsonb := rule('dm_settings'); camp dm_campaigns; cap int; dev text; room int; sent jsonb; res jsonb := '[]'; part jsonb;
        total_room int := 0; budget int := greatest(coalesce(p_max, 1000), 0); it jsonb; tpl sms_templates; out jsonb := '[]';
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

  perform dm_prepare_claim(p_campaign, 'sms');

  cap := coalesce((s->>'sms_daily_limit_per_device')::int, 100);
  sent := dm_sms_sent_today();
  foreach dev in array p_devices loop
    room := least(greatest(cap - coalesce((sent->>dev)::int, 0), 0), greatest(least(coalesce(p_per_call, 1), 10), 0));
    total_room := total_room + room;
    room := least(room, budget);
    continue when room = 0;
    with picked as (
      select r.id from dm_recipients r where r.campaign_id = p_campaign and r.status = 'queued'
      order by r.created_at, r.id limit room for update skip locked
    ), upd as (
      update dm_recipients r set status = 'sending', claimed_at = now(), device_key = left(dev, 20), attempt_count = r.attempt_count + 1
      from picked where r.id = picked.id and r.status = 'queued' returning r.id, r.token, r.contact_id
    )
    select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'token', u.token, 'phone', dm_sms_phone(c.id), 'lastName', c.last_name, 'deviceKey', dev)), '[]')
    into part from upd u join contacts c on c.id = u.contact_id;
    res := res || part;
    budget := budget - jsonb_array_length(part);
  end loop;

  if jsonb_array_length(res) = 0 then
    if dm_campaign_settle(p_campaign) then return jsonb_build_object('items', '[]'::jsonb, 'reason', 'done'); end if;
    if total_room = 0 then return jsonb_build_object('items', '[]'::jsonb, 'reason', 'daily_limit'); end if;
    return jsonb_build_object('items', '[]'::jsonb, 'reason',
      case when exists(select 1 from dm_recipients where campaign_id = p_campaign and status = 'queued') then 'busy' else 'failed_left' end);
  end if;
  -- パターン（定型文）を選んで送るとき：この配信でそのパターンを使った人数が少ないものから順に割り当てる（A・B を半分ずつ）。
  -- 送った文面・専用ページを人ごとに残す（定型文をあとで直しても、送った内容とパターン別の集計は変わらない）
  if p_templates is not null and cardinality(p_templates) > 0 then
    if cardinality(p_templates) > 10 then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;
    for it in select * from jsonb_array_elements(res) loop
      select t.* into tpl from unnest(p_templates) with ordinality u(tid, ord) join sms_templates t on t.id = u.tid
      order by (select count(*) from dm_recipients x where x.campaign_id = p_campaign and x.pattern_template_id = t.id and x.status in ('sending', 'sent')), u.ord
      limit 1;
      if tpl.id is null then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;
      update dm_recipients set pattern_template_id = tpl.id, pattern_label = left(tpl.label, 40), pattern_body = tpl.body, lp_variant = tpl.lp_variant
      where id = (it->>'id')::uuid;
      out := out || (it || jsonb_build_object('body', tpl.body, 'pattern', tpl.label));
    end loop;
    res := out;
  end if;
  perform write_audit('dm.send_batch', 'dm_campaign', p_campaign::text, jsonb_build_object('count', jsonb_array_length(res), 'channel', 'sms', 'patterns', p_templates));
  return jsonb_build_object('items', res, 'reason', null);
end $$;
revoke execute on function dm_claim_sms_batch(uuid, text[], int, int, uuid[]) from public, anon;
grant execute on function dm_claim_sms_batch(uuid, text[], int, int, uuid[]) to authenticated;

-- 専用ページ：パターンの専用ページを優先
create or replace function dm_reply_view(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r dm_recipients; t dm_test_links; s jsonb := rule('dm_settings'); ln text; exp timestamptz; v int;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{20,40}$' then return null; end if;
  select * into r from dm_recipients where token = p_token;
  if r.id is null then
    -- テスト送信のリンク（社内確認用。開封・予約・反応は記録しない）
    select * into t from dm_test_links where token = p_token and expires_at > now();
    if t.id is null then return null; end if;
    return jsonb_build_object('test', true, 'variant', 1, 'response', null, 'preferredTime', null, 'lastName', t.last_name, 'bookedSlot', null,
      'careerTiming', null, 'meetUrl', null, 'expiresAt', case when coalesce((rule('dm_booking')->>'valid_days')::int, 14) = 0 then null
        else (((now() at time zone 'Asia/Tokyo')::date + coalesce((rule('dm_booking')->>'valid_days')::int, 14) + 1)::timestamp at time zone 'Asia/Tokyo') end,
      'expired', false, 'slots', dm_booking_slots(null),
      'senderName', s->>'sender_name', 'senderContact', s->>'sender_contact', 'senderAddress', s->>'sender_address');
  end if;
  select nullif(trim(c.last_name), '') into ln from contacts c where c.id = r.contact_id and c.deleted_at is null;
  -- パターンで送った人は、そのパターンの専用ページ（P2-DM-20）。それ以外は配信の設定
  select coalesce(r.lp_variant, m.lp_variant) into v from dm_campaigns m where m.id = r.campaign_id;
  exp := dm_offer_expires(r);
  return jsonb_build_object('variant', coalesce(v, 1), 'response', r.response, 'preferredTime', r.preferred_time,
    'lastName', ln, 'bookedSlot', r.booked_slot, 'careerTiming', r.career_timing,
    'meetUrl', case when r.booked_slot is not null and r.meet_sent_slot = r.booked_slot then r.meet_url end,
    'expiresAt', exp, 'expired', exp is not null and exp <= now(),
    'slots', case when exp is not null and exp <= now() then '[]'::jsonb else dm_booking_slots(r.booked_slot) end,
    'senderName', s->>'sender_name', 'senderContact', s->>'sender_contact', 'senderAddress', s->>'sender_address');
end $$;


-- パターン別の反応（配信の詳細）
create or replace function dm_campaign_pattern_stats(p_campaign uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(x order by x->>'label' nulls first)
    from (
      select jsonb_build_object(
        'label', r.pattern_label,
        'sent', count(*) filter (where r.status = 'sent'),
        'opened', count(*) filter (where r.status = 'sent' and r.opened_at is not null),
        'booked', count(*) filter (where r.status = 'sent' and (r.booked_slot is not null or r.response = 'call_wanted')),
        'replied', count(*) filter (where r.status = 'sent' and r.response = 'replied'),
        'optOut', count(*) filter (where r.status = 'sent' and r.response = 'opt_out')) as x
      from dm_recipients r
      where r.campaign_id = p_campaign and r.status = 'sent'
      group by r.pattern_label
    ) g), '[]'::jsonb);
end $$;
revoke execute on function dm_campaign_pattern_stats(uuid) from public, anon;
grant execute on function dm_campaign_pattern_stats(uuid) to authenticated;

-- 関数の引数が変わったので、API（PostgREST）に読み直させる
notify pgrst, 'reload schema';
