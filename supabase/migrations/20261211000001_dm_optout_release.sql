-- =====================================================================
-- P2-DM-24 配信停止を画面から解除できるようにする（2026-12-11 社長指示
--   「この人配信停止ではないので、解除して欲しい。解除方法も教えて」）
--  * SMS の返信の自動判定で誤って配信停止になった人を、管理者・PM が「SMSのやり取り」画面から解除できる。
--  * 解除しても記録は消さない：dm_optout_releases に「いつ・誰が・なぜ解除したか」と元の配信停止を残し、監査ログにも書く。
--  * 返信の自動判定を見直す。以前は「やめ」「不要」「結構」「配信」などが文中のどこかにあるだけで停止にしていたため、
--    「今の会社をやめたい」「配信ありがとうございます」「結構興味あります」のような前向きな返信まで停止になっていた。
--    → 「停止」「STOP」「配信不要」「送らないで」などはっきりした言葉、または「結構です」「不要です」「やめてください」
--      だけの短い返信を配信停止にする。それ以外は「返信（要確認）」として人が読む。
-- =====================================================================

-- 解除の履歴（配信停止の行は解除時に dm_optouts から消すので、元の内容をここに残す）
create table dm_optout_releases (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid references contacts(id) on delete set null,
  email_hash text,
  phone_hash text,
  source text,
  opted_out_at timestamptz,
  reason text not null check (length(btrim(reason)) between 1 and 300),
  released_by uuid references users(id),
  released_at timestamptz not null default now()
);
create index on dm_optout_releases(contact_id);
create index on dm_optout_releases(released_at desc);

alter table dm_optout_releases enable row level security;
revoke all on dm_optout_releases from anon;
create policy dm_optout_releases_select on dm_optout_releases for select to authenticated using ((select is_manager()));
-- 書き込みは下の RPC（権限チェック付き）からのみ
revoke insert, update, delete, truncate on dm_optout_releases from authenticated;

-- 配信停止を解除する（管理者・PM のみ）。メール・電話番号どちらの停止も外す。戻り値＝外した件数
create or replace function dm_optout_release(p_contact uuid, p_reason text) returns int
language plpgsql security definer set search_path = public, extensions as $$
declare uid uuid := app_user_id(); em text; n int := 0; reason text := btrim(coalesce(p_reason, ''));
begin
  if uid is null or not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if length(reason) < 1 or length(reason) > 300 then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;
  if not exists(select 1 from contacts where id = p_contact and deleted_at is null) then raise exception 'NOT_FOUND' using errcode = 'P0002'; end if;
  select email_normalized into em from contacts where id = p_contact;

  with gone as (
    delete from dm_optouts o
    where o.contact_id = p_contact
       or (o.phone_hash is not null and o.phone_hash in (select p.phone_hash from contact_phones p where p.contact_id = p_contact))
       or (em is not null and o.email_hash = email_hash(em))
    returning o.*
  )
  insert into dm_optout_releases(contact_id, email_hash, phone_hash, source, opted_out_at, reason, released_by)
  select p_contact, g.email_hash, g.phone_hash, g.source, g.created_at, reason, uid from gone g;
  get diagnostics n = row_count;

  -- 一斉 DM の反応「配信停止」は誤判定だったので「返信」に直す（反応一覧・DMの反応に戻すため）。返信本文はそのまま残る
  update dm_recipients set response = 'replied' where contact_id = p_contact and response = 'opt_out';

  perform write_audit('dm.optout_release', 'contact', p_contact::text, jsonb_build_object('released', n, 'reason', reason));
  return n;
end $$;
revoke execute on function dm_optout_release(uuid, text) from public, anon;
grant execute on function dm_optout_release(uuid, text) to authenticated;

-- SMS 返信の判定を見直し（はっきり停止を求める言葉だけを配信停止にする）
create or replace function dm_classify_sms_reply(p_text text) returns text
language sql immutable as $$
  with t as (select btrim(coalesce(p_text, ''), E' \t\r\n　。、！!？?．.') as s)
  select case
    when s ~* '(停止|ていし|テイシ|stop|unsubscribe|迷惑|配信不要|配信しないで|配信やめ|配信を?止め|送らないで|送ってこないで|送信しないで|連絡しないで|連絡不要|連絡いらない)' then 'opt_out'
    when s ~* '^(もう)?(結構|けっこう|不要|いらない|要らない|いりません|要りません|やめて|止めて)(です|ください|下さい|くれ)?$' then 'opt_out'
    when s ~* '^(はい|ハイ|ﾊｲ|希望|お願い|おねがい|1|１|yes|ok|電話)' then 'call_wanted'
    else 'replied' end
  from t
$$;
