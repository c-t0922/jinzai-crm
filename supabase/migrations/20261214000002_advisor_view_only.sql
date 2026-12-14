-- P1-AUTH-07 最高顧問責任者（advisor）＝閲覧のみ。
-- ・経営陣（executive）の閲覧権限（ホーム・分析・顧客分析・成約/売上の閲覧）をすべて含む。
--   DB 側の executive の判定（RLS・集計 RPC）は has_role('executive') で行っているため、
--   has_role('executive') を advisor にも true にして漏れなく揃える。
-- ・加えて DM 配信の一覧（配信ごとの件数・反応率の集計）だけ閲覧できる。
-- ・書き込み系の RPC・ポリシーは is_manager() / is_admin() / 担当者判定のままなので、advisor は何も変更できない。
-- ・顧客の氏名・電話番号など個人が分かる画面（顧客一覧・架電センター・DMの反応・SMSのやり取り・配信の詳細）は見せない。

create or replace function has_role(r app_role) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from user_roles where user_id = app_user_id()
                  and (role = r or (r = 'executive' and role = 'advisor')))
     and (r <> 'admin' or mfa_ok())
$$;

create or replace function dm_campaign_stats(p_campaign uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare res jsonb;
begin
  if not (is_manager() or has_role('advisor')) then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(row_to_json(t) order by t."createdAt" desc), '[]') into res from (
    select m.id, m.name, m.channel, m.subject, m.body, m.status, m.target_count as "targetCount", m.created_at as "createdAt",
           m.filter_definition as filter,
           count(r.*) filter (where r.status = 'queued') as queued,
           count(r.*) filter (where r.status = 'sending') as sending,
           count(distinct r.contact_id) filter (where r.status = 'sent') as sent,
           count(r.*) filter (where r.status = 'failed') as failed,
           count(r.*) filter (where dm_retryable(r.status, r.error_code, r.attempt_count)) as "failedRetryable",
           count(r.*) filter (where r.status = 'skipped') as skipped,
           greatest(m.target_count - count(distinct r.contact_id) filter (where r.status = 'sent')
                    - count(r.*) filter (where r.status = 'skipped' or (r.status = 'failed' and not dm_retryable(r.status, r.error_code, r.attempt_count))), 0) as remaining,
           max(r.sent_at) as "lastSentAt",
           count(r.*) filter (where r.opened_at is not null) as opened,
           count(r.*) filter (where r.response = 'call_wanted' and r.booked_slot is not null) as booked,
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
