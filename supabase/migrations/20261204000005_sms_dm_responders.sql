-- =====================================================================
-- P2-DM-23 DM に反応した人と SMS でやり取りできるようにする（2026-12-04 社長指示
--   「DMで反応があった人は今架電しているので、その人はSMSのやり取りできるようにして」）
--  * 「SMS のやり取り」の一覧に、DM に反応した人（専用ページを開いた・電話希望・予約・返信）を
--    SMS のやり取りが無くても並べる（直近 30 日）。押すと会話が開き、そのまま送れる。
--  * 送れる人に「DM（メール・SMS どちらでも）に反応した人」を加える。配信停止・架電禁止・許諾なし・
--    携帯番号なしの人に送れないのは今まで通り。
-- =====================================================================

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
                    where r.contact_id = c.id and r.status = 'sent')
     -- DM（メールでも）に反応した人には、SMS で連絡を始められる（P2-DM-23）
     and not exists(select 1 from dm_recipients r where r.contact_id = c.id
                    and (r.opened_at is not null or r.response in ('call_wanted', 'replied'))) then 'never_contacted'
    else null end
  from (select p_contact as id) k left join contacts c on c.id = k.id
$$;
revoke execute on function sms_block_reason(uuid) from public, anon, authenticated;

-- 会話の一覧（新しい順）。SMS のやり取りがある人＋DM に反応した人（直近 30 日、やり取りがまだ無い人）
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
           coalesce((select s.body from sms_messages s where s.id = g.last_id), g.dm_note) as "lastBody",
           (select s.direction from sms_messages s where s.id = g.last_id) as "lastDirection",
           (select u.name from assignments a join users u on u.id = a.user_id where a.contact_id = g.contact_id and a.released_at is null) as "assignee",
           (g.contact_id is not null and (exists(select 1 from dm_optouts o where o.contact_id = g.contact_id)
             or exists(select 1 from dm_optouts o join contact_phones p on p.phone_hash = o.phone_hash where p.contact_id = g.contact_id))) as "optedOut",
           (select case when bool_or(r.booked_slot is not null) then 'booked' when bool_or(r.response = 'call_wanted') then 'call_wanted'
                        when bool_or(r.response = 'replied') then 'replied' when bool_or(r.opened_at is not null) then 'opened' end
              from dm_recipients r where r.contact_id = g.contact_id and r.sent_at > now() - interval '60 days') as "dmReaction"
    from (
      select coalesce(s.contact_id::text, 'n/' || (array_agg(s.id order by s.created_at))[1]::text) as key,
             s.contact_id, max(s.phone_tail) as tail, max(s.created_at) as last_at,
             (array_agg(s.id order by s.created_at desc))[1] as last_id,
             count(*) filter (where s.direction = 'in' and s.read_at is null) as unread, null::text as dm_note
      from sms_messages s
      where s.created_at > now() - interval '180 days'
        and (mgr or (s.contact_id is not null and exists(select 1 from assignments a where a.contact_id = s.contact_id and a.released_at is null and a.user_id = me)))
      group by s.contact_id, case when s.contact_id is null then s.phone_hash end
      union all
      -- DM に反応した人（SMS のやり取りがまだ無い人）。配信停止・興味なしは除く
      select r.contact_id::text, r.contact_id, null, max(greatest(r.opened_at, r.last_opened_at, r.responded_at)), null::uuid, 0,
             case when bool_or(r.booked_slot is not null) then '専用ページから予約しました'
                  when bool_or(r.response = 'call_wanted') then '電話希望の反応がありました'
                  else '専用ページを開きました' end || '（まだSMSのやり取りはありません）'
      from dm_recipients r join contacts c2 on c2.id = r.contact_id and c2.deleted_at is null
      where (r.opened_at is not null or r.response in ('call_wanted', 'replied'))
        and greatest(r.opened_at, r.responded_at) > now() - interval '30 days'
        and not exists(select 1 from sms_messages s where s.contact_id = r.contact_id)
        and not exists(select 1 from dm_recipients x where x.contact_id = r.contact_id and x.response in ('opt_out', 'not_interested'))
        and (mgr or exists(select 1 from assignments a where a.contact_id = r.contact_id and a.released_at is null and a.user_id = me))
      group by r.contact_id
    ) g left join contacts c on c.id = g.contact_id
    where not coalesce(p_unread, false) or g.unread > 0
    order by g.last_at desc
    limit least(greatest(coalesce(p_limit, 100), 1), 500)) t;
  return res;
end $$;
revoke execute on function sms_threads(boolean, int) from public, anon;
grant execute on function sms_threads(boolean, int) to authenticated;
