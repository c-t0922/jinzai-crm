-- =====================================================================
-- DM の反応をリアルタイムで見る画面（2026-12-01、社長指示 P2-DM-10）
--  * 「専用ページを開いた・予約した・電話希望・SMS で返信した」人を、新しい順に一覧する（架電センターへ 1 クリック）。
--  * 管理者・PM は全員分、架電担当・チームリーダーは自分に割り当てられた人だけ。
--  * 開いた後にまだ電話していない人を「未架電」として目立たせる。
-- =====================================================================

create index if not exists dm_recipients_activity_idx on dm_recipients(greatest(opened_at, responded_at) desc)
  where opened_at is not null or responded_at is not null;

create or replace function dm_live(p_hours int default 72) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare me uuid := app_user_id(); mgr boolean := is_manager(); res jsonb;
begin
  if me is null then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if not mgr and not (has_role('caller') or has_role('team_leader')) then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(t order by t."activityAt" desc), '[]') into res from (
    select r.id as "id", c.id as "contactId", coalesce(nullif(c.full_name, ''), '（氏名なし）') as "name", c.area_pref as "pref",
           k.name as "campaign", r.opened_at as "openedAt", r.last_opened_at as "lastOpenedAt", r.open_count as "openCount",
           coalesce(r.response, 'opened') as "response", r.booked_slot as "bookedSlot", r.reply_text as "replyText",
           greatest(r.opened_at, r.last_opened_at, r.responded_at) as "activityAt",
           a.user_id = me as "mine", u.name as "assignee",
           (select max(l.started_at) from call_logs l where l.contact_id = c.id and l.started_at >= coalesce(r.opened_at, r.responded_at)) as "calledAt"
    from dm_recipients r
    join dm_campaigns k on k.id = r.campaign_id
    join contacts c on c.id = r.contact_id and c.deleted_at is null
    left join assignments a on a.contact_id = c.id and a.released_at is null
    left join users u on u.id = a.user_id
    where (r.opened_at is not null or r.responded_at is not null)
      and greatest(r.opened_at, r.responded_at) > now() - make_interval(hours => least(greatest(coalesce(p_hours, 72), 1), 24 * 14))
      and coalesce(r.response, '') not in ('opt_out', 'not_interested')
      and (mgr or a.user_id = me)
    order by greatest(r.opened_at, r.responded_at) desc
    limit 300
  ) t;
  return res;
end $$;
revoke execute on function dm_live(int) from public, anon;
grant execute on function dm_live(int) to authenticated;
