-- =====================================================================
-- DM のテスト送信（2026-12-01、社長指示 P2-DM-04）
--  * 本番の配信前に、社内の人が自分の携帯・メールに同じ文面を送って届き方を確認する。
--  * テスト用リンクは dm_test_links に持ち、お客様のデータ（dm_recipients）とは別。開封・予約・反応は記録しない。
--  * 送り先の電話番号・メールアドレスは保存しない（宛名に使う姓だけ保存。7 日で無効）。
-- =====================================================================

create table dm_test_links (
  id uuid primary key default gen_random_uuid(),
  token text not null unique,
  last_name text not null check (char_length(last_name) between 1 and 20),
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days'
);
create index dm_test_links_expires_idx on dm_test_links(expires_at);
alter table dm_test_links enable row level security;
create policy dm_test_links_select on dm_test_links for select to authenticated using ((select is_manager()));
revoke all on dm_test_links from anon;
revoke insert, update, delete, truncate on dm_test_links from authenticated;

-- テスト用リンクを作る（管理者・PM）。古いものはここで掃除する
create or replace function dm_test_link_create(p_last_name text) returns text
language plpgsql security definer set search_path = public, extensions as $$
declare tok text := translate(encode(extensions.gen_random_bytes(18), 'base64'), '+/', '-_');
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if coalesce(trim(p_last_name), '') = '' or char_length(trim(p_last_name)) > 20 then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;
  delete from dm_test_links where expires_at < now();
  insert into dm_test_links(token, last_name, created_by) values (tok, trim(p_last_name), app_user_id());
  perform write_audit('dm.test_send', 'dm_test_link', tok, null);
  return tok;
end $$;

-- テスト用リンクかどうか（専用ページの予約・反応ボタンで、記録せずに完了表示にするため）
create or replace function dm_is_test_token(p_token text) returns boolean
language sql stable security definer set search_path = public as $$
  select p_token ~ '^[A-Za-z0-9_-]{20,40}$'
     and not exists(select 1 from dm_recipients where token = p_token)
     and exists(select 1 from dm_test_links where token = p_token and expires_at > now())
$$;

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
      'careerTiming', null, 'expiresAt', case when coalesce((rule('dm_booking')->>'valid_days')::int, 14) = 0 then null
        else (((now() at time zone 'Asia/Tokyo')::date + coalesce((rule('dm_booking')->>'valid_days')::int, 14) + 1)::timestamp at time zone 'Asia/Tokyo') end,
      'expired', false, 'slots', dm_booking_slots(null),
      'senderName', s->>'sender_name', 'senderContact', s->>'sender_contact', 'senderAddress', s->>'sender_address');
  end if;
  select nullif(trim(c.last_name), '') into ln from contacts c where c.id = r.contact_id and c.deleted_at is null;
  exp := dm_offer_expires(r);
  return jsonb_build_object('response', r.response, 'preferredTime', r.preferred_time,
    'lastName', ln, 'bookedSlot', r.booked_slot, 'careerTiming', r.career_timing,
    'expiresAt', exp, 'expired', exp is not null and exp <= now(),
    'slots', case when exp is not null and exp <= now() then '[]'::jsonb else dm_booking_slots(r.booked_slot) end,
    'senderName', s->>'sender_name', 'senderContact', s->>'sender_contact', 'senderAddress', s->>'sender_address');
end $$;

revoke execute on function dm_test_link_create(text), dm_is_test_token(text) from public;
grant execute on function dm_test_link_create(text) to authenticated;
grant execute on function dm_is_test_token(text) to anon, authenticated;
