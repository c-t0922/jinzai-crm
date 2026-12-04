-- =====================================================================
-- P1-CALL-10 架電センターを「担当なし・全員共通」で使えるようにする（2026-12-04 社長指示）
--  社長「担当制は消して二人で共通して見れるようにして」（架電担当は千葉さん・西島さんの 2 人、走り出しなので協力して架電）。
--  * call_rules.shared_queue（true/false）で切り替える。false（既定）は今までどおり「自分の担当だけ」。
--  * true のとき、架電センターの一覧（cc_queue）と「次の顧客」（cc_next）は、
--      - 誰かの担当になっている顧客（担当者に関係なく全員分）
--      - DM の専用ページを開いた・予約した・電話希望/返信した顧客（担当が付いていなくても）
--    を全員に同じように出す。担当の割り当て（assignments）自体は変えない（false に戻せば元どおり）。
--  * 同じ人に 2 人が同時に電話しないことは、今までどおり架電ロック（contact_locks）で守る。
--  * 発信可否・利用許諾・架電禁止・時間帯の確認（call_block_reason / cc_start_call）は変更しない。
-- =====================================================================
insert into call_rules(key, value, description) values
  ('shared_queue', 'false'::jsonb, '架電センターを全員共通にする（true＝担当に関係なく全員が同じ一覧を見る）')
on conflict (key) do nothing;

create or replace function cc_shared_queue() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select value = 'true'::jsonb from call_rules where key = 'shared_queue'), false)
$$;
revoke execute on function cc_shared_queue() from public, anon;
grant execute on function cc_shared_queue() to authenticated;

-- 架電センターに出す顧客（自分の担当、共通モードなら全員分＋DM の反応者）
create or replace function cc_pool(p_user uuid) returns table(contact_id uuid, call_list_id uuid)
language sql stable security definer set search_path = public as $$
  select distinct on (p.contact_id) p.contact_id, p.call_list_id
  from (
    select a.contact_id, a.call_list_id
    from assignments a
    where a.released_at is null and (a.user_id = p_user or cc_shared_queue())
      and (a.call_list_id is null or exists(select 1 from call_lists cl2 where cl2.id = a.call_list_id and cl2.status = 'active'))
    union all
    select r.contact_id, null::uuid
    from dm_recipients r
    where cc_shared_queue() and r.status = 'sent'
      and (r.opened_at is not null or r.booked_slot is not null or r.response in ('call_wanted', 'replied'))
  ) p
  order by p.contact_id, p.call_list_id nulls last
$$;
revoke execute on function cc_pool(uuid) from public, anon, authenticated;

-- 架電キュー（左カラム）
create or replace function cc_queue(p_tab text default 'today', p_limit int default 100) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := require_user(); res jsonb;
begin
  with mine as (
    select c.*, queue_rank(c) as rnk, p.call_list_id,
      (select l.user_id from contact_locks l where l.contact_id = c.id and l.expires_at > now()) as locked_by
    from cc_pool(uid) p join contacts c on c.id = p.contact_id
    where c.callable and c.queue_state in ('new','recall') and c.deleted_at is null
      and (c.recall_block_until is null or c.recall_block_until <= now())
  ), tabbed as (
    select * from mine m where case p_tab
      when 'today' then (m.next_call_at is null or m.next_call_at <= now() + interval '12 hours')
      when 'recall' then m.queue_state = 'recall'
      when 'new' then m.primary_source = 'lp' and m.call_count = 0
      when 'untouched' then m.call_count = 0
      else true end
  )
  select jsonb_build_object(
    'items', coalesce((select jsonb_agg(jsonb_build_object(
        'id', t.id, 'name', t.full_name, 'area', t.area_pref, 'queueState', t.queue_state,
        'nextCallAt', t.next_call_at, 'callCount', t.call_count, 'lastCallResult', t.last_call_result,
        'rank', t.rnk, 'source', t.primary_source, 'lockedByOther', t.locked_by is not null and t.locked_by <> uid)
        order by (t.next_call_at is not null and t.next_call_at > now()), t.rnk, t.next_call_at nulls last, t.first_inquiry_at desc nulls last)
      from (select * from tabbed order by (next_call_at is not null and next_call_at > now()), rnk, next_call_at nulls last, first_inquiry_at desc nulls last limit p_limit) t), '[]'),
    'counts', jsonb_build_object(
      'today', (select count(*) from mine where next_call_at is null or next_call_at <= now() + interval '12 hours'),
      'recall', (select count(*) from mine where queue_state = 'recall'),
      'new', (select count(*) from mine where primary_source = 'lp' and call_count = 0),
      'untouched', (select count(*) from mine where call_count = 0),
      'total', (select count(*) from mine)),
    'shared', cc_shared_queue()
  ) into res;
  return res;
end $$;

-- 次の顧客を取得してロック（自動発信はしない）
create or replace function cc_next(p_skip uuid default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare uid uuid := require_user(); cid uuid; exp timestamptz;
begin
  if not can_call_role() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  -- 自分が保持している他のロックは解放
  delete from contact_locks where user_id = uid;

  for cid in
    select c.id
    from cc_pool(uid) p join contacts c on c.id = p.contact_id
    where c.callable and c.queue_state in ('new','recall') and c.deleted_at is null
      and (c.next_call_at is null or c.next_call_at <= now())
      and (c.recall_block_until is null or c.recall_block_until <= now())
      and (p_skip is null or c.id <> p_skip)
      and not exists(select 1 from contact_locks l where l.contact_id = c.id and l.expires_at > now() and l.user_id <> uid)
    order by queue_rank(c), c.next_call_at nulls last, c.first_inquiry_at desc nulls last
    limit 20
  loop
    exp := try_lock(cid, uid);
    if exp is not null then
      return jsonb_build_object('contact', cc_contact_card(cid), 'lockExpiresAt', exp);
    end if;
  end loop;
  return jsonb_build_object('contact', null);
end $$;

-- 共通モードでは、架電できる人（架電担当の役割）は共通の一覧に出た顧客を開ける
create or replace function can_view_contact(p_contact uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select is_manager()
      or exists(select 1 from assignments a where a.contact_id = p_contact and a.released_at is null
                and (a.user_id = app_user_id() or a.user_id = any(led_member_ids())))
      or exists(select 1 from appointments ap where ap.contact_id = p_contact
                and (ap.advisor_user_id = app_user_id() or ap.booked_by = app_user_id()))
      or (cc_shared_queue() and can_call_role() and exists(select 1 from cc_pool(app_user_id()) p where p.contact_id = p_contact))
$$;
