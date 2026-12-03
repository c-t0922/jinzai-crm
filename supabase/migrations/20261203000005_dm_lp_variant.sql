-- =====================================================================
-- 専用ページ（LP）をスマホ専用の 2 案にし、配信ごとにどちらを使うか選べるようにする（2026-12-03 社長指示 P2-DM-16）
--  * 1 = 特別オファー型（白×深緑）、2 = 問いかけ型（黒×オレンジ）
--  * 専用ページの見た目だけの設定なので、ページの URL に ?v=1 / ?v=2 を付けて見比べることもできる
-- =====================================================================
alter table dm_campaigns add column lp_variant smallint not null default 1 check (lp_variant in (1, 2));
comment on column dm_campaigns.lp_variant is '専用ページのデザイン（1=特別オファー型、2=問いかけ型）';

create or replace function dm_campaign_set_lp_variant(p_campaign uuid, p_variant int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if p_variant is null or p_variant not in (1, 2) then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;
  update dm_campaigns set lp_variant = p_variant where id = p_campaign;
  if not found then raise exception 'NOT_FOUND' using errcode = 'P0002'; end if;
  perform write_audit('dm.set_lp_variant', 'dm_campaigns', p_campaign::text, jsonb_build_object('lp_variant', p_variant));
end $$;
revoke execute on function dm_campaign_set_lp_variant(uuid, int) from public, anon;
grant execute on function dm_campaign_set_lp_variant(uuid, int) to authenticated;

-- 専用ページ：配信で選んだデザイン（variant）も返す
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
  select lp_variant into v from dm_campaigns where id = r.campaign_id;
  exp := dm_offer_expires(r);
  return jsonb_build_object('variant', coalesce(v, 1), 'response', r.response, 'preferredTime', r.preferred_time,
    'lastName', ln, 'bookedSlot', r.booked_slot, 'careerTiming', r.career_timing,
    'meetUrl', case when r.booked_slot is not null and r.meet_sent_slot = r.booked_slot then r.meet_url end,
    'expiresAt', exp, 'expired', exp is not null and exp <= now(),
    'slots', case when exp is not null and exp <= now() then '[]'::jsonb else dm_booking_slots(r.booked_slot) end,
    'senderName', s->>'sender_name', 'senderContact', s->>'sender_contact', 'senderAddress', s->>'sender_address');
end $$;
