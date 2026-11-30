-- UI/UX 改善（P1-UX-01〜03）
-- 1) ホーム画面「今日の状況」を 1 回の往復で返す home_summary()
-- 2) KPI 集計の高速化：顧客総数などを 1 回の走査で数える／流入経路の条件が無いときは顧客表を結合しない／日時の索引
-- 3) 架電メモの定型文（call_rules.memo_templates。管理画面から変更可）

create index if not exists call_logs_started_at_idx on call_logs(started_at);
create index if not exists call_results_call_started_at_idx on call_results(call_started_at);

insert into call_rules(key, value, description) values
 ('memo_templates', '["折り返し希望","夕方以降なら可","土日希望","家族が応答","転職は検討中","今は忙しいとのこと","資料送付を希望","番号違いの可能性"]', '架電メモの定型文（ワンタップで挿入）')
on conflict (key) do nothing;

create or replace function kpi_dashboard(p jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  users_scope uuid[] := kpi_scope_users(p);
  d_from timestamptz := ((coalesce(p->>'from', to_char(now() at time zone 'Asia/Tokyo','YYYY-MM-DD')))::date)::timestamp at time zone 'Asia/Tokyo';
  d_to timestamptz := ((coalesce(p->>'to', to_char(now() at time zone 'Asia/Tokyo','YYYY-MM-DD')))::date + 1)::timestamp at time zone 'Asia/Tokyo';
  span interval := d_to - d_from;
  list_id uuid := nullif(p->>'listId','')::uuid;
  src text := nullif(p->>'source','');
  gran text := coalesce(p->>'granularity', case when span > interval '62 days' then 'month' when span > interval '14 days' then 'week' else 'day' end);
  res jsonb;
  is_full boolean := is_manager() or has_role('executive');
begin
  with
  calls as (
    select cl.id, cl.started_at, cl.user_id, cl.contact_id, cl.call_list_id, cl.duration_sec, cl.answered_at
    from call_logs cl
    where cl.started_at >= d_from - span and cl.started_at < d_to and cl.status <> 'canceled'
      and (users_scope is null or cl.user_id = any(users_scope))
      and (list_id is null or cl.call_list_id = list_id)
      and (src is null or exists(select 1 from contacts c where c.id = cl.contact_id and c.primary_source = src))
  ),
  results as (
    select r.*, m.category from call_results r join call_result_masters m on m.code = r.result_code
    where r.call_started_at >= d_from - span and r.call_started_at < d_to
      and (users_scope is null or r.user_id = any(users_scope))
      and (list_id is null or r.call_list_id = list_id)
      and (src is null or exists(select 1 from contacts c where c.id = r.contact_id and c.primary_source = src))
  ),
  appts as (
    select a.* from appointments a join contacts c on c.id = a.contact_id
    where (users_scope is null or a.booked_by = any(users_scope) or a.advisor_user_id = any(users_scope))
      and (src is null or c.primary_source = src)
  ),
  cur as (
    select
      (select count(*) from calls where started_at >= d_from) as calls,
      (select count(distinct contact_id) from calls where started_at >= d_from) as unique_contacts,
      (select count(*) from results where call_started_at >= d_from and is_connected) as connects,
      (select count(*) from results where call_started_at >= d_from and result_code = 'appointment') as appointments,
      (select coalesce(sum(duration_sec),0) from calls where started_at >= d_from and answered_at is not null) as talk_sec,
      (select count(*) from calls where started_at >= d_from and answered_at is not null) as answered,
      (select count(*) from appts where scheduled_at >= d_from and scheduled_at < d_to and status <> 'canceled') as appt_target,
      (select count(*) from appts where scheduled_at >= d_from and scheduled_at < d_to and status = 'done') as appt_done,
      (select extract(epoch from sum(last - first)) / 3600.0 from (
         select user_id, (started_at at time zone 'Asia/Tokyo')::date d, min(started_at) first, max(started_at) last
         from calls where started_at >= d_from group by 1, 2) w) as work_hours
  ),
  prev as (
    select
      (select count(*) from calls where started_at < d_from) as calls,
      (select count(*) from results where call_started_at < d_from and is_connected) as connects,
      (select count(*) from results where call_started_at < d_from and result_code = 'appointment') as appointments
  )
  select jsonb_build_object(
    'range', jsonb_build_object('from', d_from, 'to', d_to, 'granularity', gran),
    'scope', case when users_scope is null then 'all' when array_length(users_scope,1) = 1 then 'user' else 'team' end,
    'totals', case when is_full then (select jsonb_build_object('contacts', count(*), 'callable', count(*) filter (where callable),
        'untouchedCallable', count(*) filter (where callable and call_count = 0 and queue_state = 'new'))
        from contacts where deleted_at is null)
      else jsonb_build_object(
        'contacts', null,
        'callable', (select count(*) from assignments a join contacts c on c.id = a.contact_id where a.released_at is null and a.user_id = any(users_scope) and c.callable),
        'untouchedCallable', (select count(*) from assignments a join contacts c on c.id = a.contact_id where a.released_at is null and a.user_id = any(users_scope) and c.callable and c.call_count = 0)) end,
    'current', (select to_jsonb(cur) from cur),
    'previous', (select to_jsonb(prev) from prev),
    'series', (select coalesce(jsonb_agg(jsonb_build_object('bucket', to_char(b, 'YYYY-MM-DD'), 'calls', coalesce(c.calls, 0),
                 'connects', coalesce(r.connects, 0), 'appointments', coalesce(r.appts, 0)) order by b), '[]')
        from (select date_trunc(gran, started_at at time zone 'Asia/Tokyo') b, count(*) calls from calls where started_at >= d_from group by 1) c
        full join (select date_trunc(gran, call_started_at at time zone 'Asia/Tokyo') b, count(*) filter (where is_connected) connects,
                          count(*) filter (where result_code = 'appointment') appts
                   from results where call_started_at >= d_from group by 1) r using (b)),
    'resultBreakdown', (select coalesce(jsonb_agg(jsonb_build_object('code', m.code, 'label', m.label, 'category', m.category, 'count', coalesce(n, 0)) order by m.sort_order), '[]')
        from call_result_masters m left join (select result_code, count(*) n from results where call_started_at >= d_from group by 1) r on r.result_code = m.code
        where m.code <> 'not_called'),
    'byHour', (select coalesce(jsonb_agg(jsonb_build_object('hour', h, 'calls', calls, 'connects', connects) order by h), '[]') from (
        select extract(hour from r.call_started_at at time zone 'Asia/Tokyo')::int h, count(*) calls, count(*) filter (where r.is_connected) connects
        from results r where r.call_started_at >= d_from and r.result_code <> 'not_called'
        group by 1) z),
    'byUser', (select coalesce(jsonb_agg(jsonb_build_object('userId', u.id, 'name', u.name, 'calls', calls, 'connects', connects, 'appointments', appts) order by appts desc, calls desc), '[]') from (
        select r.user_id, count(*) calls, count(*) filter (where r.is_connected) connects, count(*) filter (where r.result_code = 'appointment') appts
        from results r where r.call_started_at >= d_from group by 1) z join users u on u.id = z.user_id),
    'byTeam', (select coalesce(jsonb_agg(jsonb_build_object('teamId', t.id, 'name', t.name, 'calls', calls, 'connects', connects, 'appointments', appts) order by appts desc), '[]') from (
        select tm.team_id, count(*) calls, count(*) filter (where r.is_connected) connects, count(*) filter (where r.result_code = 'appointment') appts
        from results r join team_members tm on tm.user_id = r.user_id where r.call_started_at >= d_from group by 1) z join teams t on t.id = z.team_id),
    'byList', (select coalesce(jsonb_agg(jsonb_build_object('listId', l.id, 'name', l.name, 'calls', calls, 'connects', connects, 'appointments', appts) order by appts desc), '[]') from (
        select r.call_list_id, count(*) calls, count(*) filter (where r.is_connected) connects, count(*) filter (where r.result_code = 'appointment') appts
        from results r where r.call_started_at >= d_from and r.call_list_id is not null group by 1) z join call_lists l on l.id = z.call_list_id),
    'bySource', (select coalesce(jsonb_agg(jsonb_build_object('source', src2, 'calls', calls, 'connects', connects, 'appointments', appts) order by appts desc), '[]') from (
        select c.primary_source src2, count(*) calls, count(*) filter (where r.is_connected) connects, count(*) filter (where r.result_code = 'appointment') appts
        from results r join contacts c on c.id = r.contact_id where r.call_started_at >= d_from group by 1) z),
    'goals', (select coalesce(jsonb_object_agg(metric, total), '{}') from (
        select metric, sum(target_value) total from goals
        where period = to_char(d_from at time zone 'Asia/Tokyo', 'YYYY-MM')
          and ((users_scope is null and scope = 'org') or (users_scope is not null and scope = 'user' and user_id = any(users_scope)))
        group by metric) g)
  ) into res;
  return res;
end $$;

/**
 * ホーム画面の集計。範囲は kpi_scope_users と同じ（架電担当＝自分、リーダー＝チーム、管理者・経営＝全体）。
 * 比較は「昨日の同じ時刻まで」「先週の同じ曜日の同じ時刻まで」（途中経過どうしで比べる）。
 * 顧客名は顧客を閲覧できるロールにだけ返す（経営陣には返さない）。
 */
create or replace function home_summary(p jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  uid uuid := require_user();
  v_scope uuid[] := kpi_scope_users(p);
  now_jst timestamp := now() at time zone 'Asia/Tokyo';
  d0 timestamptz := date_trunc('day', now_jst) at time zone 'Asia/Tokyo';
  m0 timestamptz := date_trunc('month', now_jst) at time zone 'Asia/Tokyo';
  since timestamptz := least(d0 - interval '13 days', m0);
  ym text := to_char(now_jst, 'YYYY-MM');
  see_names boolean := is_manager() or can_call_role() or has_role('career_advisor');
  res jsonb;
begin
  with
  calls as (
    select user_id, started_at t from call_logs
    where started_at >= since and status <> 'canceled' and (v_scope is null or user_id = any(v_scope))
  ),
  results as (
    select user_id, call_started_at t, is_connected, result_code from call_results
    where call_started_at >= since and (v_scope is null or user_id = any(v_scope))
  ),
  periods(k, f, u) as (values
    ('today', d0, now()),
    ('yesterdaySameTime', d0 - interval '1 day', now() - interval '1 day'),
    ('yesterday', d0 - interval '1 day', d0),
    ('lastWeekSameTime', d0 - interval '7 days', now() - interval '7 days'),
    ('month', m0, now())
  ),
  agg as (
    select p.k,
      (select count(*) from calls c where c.t >= p.f and c.t < p.u) calls,
      (select count(*) from results r where r.t >= p.f and r.t < p.u and r.is_connected) connects,
      (select count(*) from results r where r.t >= p.f and r.t < p.u and r.result_code = 'appointment') appointments
    from periods p
  ),
  members as (
    select u.id, u.name from users u
    where u.status = 'active' and (v_scope is null or u.id = any(v_scope))
      and (exists(select 1 from user_roles ur where ur.user_id = u.id and ur.role in ('caller','team_leader'))
           or exists(select 1 from calls c where c.user_id = u.id))
  ),
  goal as (
    select metric, sum(target_value) v from goals g
    where g.period = ym and ((v_scope is null and g.scope = 'org') or (v_scope is not null and g.scope = 'user' and g.user_id = any(v_scope)))
    group by metric
  ),
  mine as (
    select c.id, c.full_name, c.queue_state, c.next_call_at, c.primary_source, c.call_count, a.user_id = uid as own
    from assignments a join contacts c on c.id = a.contact_id
    where a.released_at is null and (v_scope is null or a.user_id = any(v_scope))
      and c.callable and c.queue_state in ('new','recall') and c.deleted_at is null
  ),
  appts as (
    select a.* from appointments a
    where (v_scope is null or a.booked_by = any(v_scope) or a.advisor_user_id = any(v_scope))
  )
  select jsonb_build_object(
    'scope', case when v_scope is null then 'all' when array_length(v_scope, 1) = 1 then 'user' else 'team' end,
    'now', now(),
    'periods', (select jsonb_object_agg(k, jsonb_build_object('calls', calls, 'connects', connects, 'appointments', appointments)) from agg),
    'goals', jsonb_build_object(
      'calls', (select v from goal where metric = 'calls'),
      'connects', (select v from goal where metric = 'connects'),
      'appointments', (select v from goal where metric = 'appointments')),
    'businessDays', jsonb_build_object(
      'total', (select count(*) from generate_series(date_trunc('month', now_jst)::date, (date_trunc('month', now_jst) + interval '1 month - 1 day')::date, '1 day') d where extract(isodow from d) < 6),
      'elapsed', (select count(*) from generate_series(date_trunc('month', now_jst)::date, now_jst::date, '1 day') d where extract(isodow from d) < 6)),
    'series', (select coalesce(jsonb_agg(jsonb_build_object('day', to_char(d, 'YYYY-MM-DD'), 'calls', coalesce(c.n, 0), 'appointments', coalesce(r.n, 0)) order by d), '[]')
               from generate_series(date_trunc('day', now_jst) - interval '13 days', date_trunc('day', now_jst), '1 day') d
               left join (select date_trunc('day', t at time zone 'Asia/Tokyo') dd, count(*) n from calls group by 1) c on c.dd = d
               left join (select date_trunc('day', t at time zone 'Asia/Tokyo') dd, count(*) n from results where result_code = 'appointment' group by 1) r on r.dd = d),
    'members', (select coalesce(jsonb_agg(jsonb_build_object(
        'userId', m.id, 'name', m.name, 'isMe', m.id = uid,
        'calls', coalesce(cs.calls, 0), 'connects', coalesce(rs.connects, 0), 'appointments', coalesce(rs.appts, 0),
        'monthAppointments', coalesce(rs.mappts, 0),
        'monthGoal', (select sum(target_value) from goals g where g.scope = 'user' and g.user_id = m.id and g.metric = 'appointments' and g.period = ym),
        'lastCallAt', cs.last_at)
        order by coalesce(rs.appts, 0) desc, coalesce(cs.calls, 0) desc, m.name), '[]')
        from members m
        left join (select user_id, count(*) filter (where t >= d0) calls, max(t) filter (where t >= d0) last_at from calls group by 1) cs on cs.user_id = m.id
        left join (select user_id, count(*) filter (where t >= d0 and is_connected) connects,
                     count(*) filter (where t >= d0 and result_code = 'appointment') appts,
                     count(*) filter (where t >= m0 and result_code = 'appointment') mappts from results group by 1) rs on rs.user_id = m.id),
    'pending', jsonb_build_object(
      'recallDue', (select count(*) from mine where queue_state = 'recall' and next_call_at <= now()),
      'recallLaterToday', (select count(*) from mine where queue_state = 'recall' and next_call_at > now() and next_call_at < d0 + interval '1 day'),
      'newLeads', (select count(*) from mine where primary_source = 'lp' and call_count = 0),
      'callable', (select count(*) from mine where next_call_at is null or next_call_at <= now()),
      'myCallable', (select count(*) from mine where own and (next_call_at is null or next_call_at <= now())),
      'apptsToday', (select count(*) from appts where scheduled_at >= d0 and scheduled_at < d0 + interval '1 day' and status in ('scheduled','rescheduled')),
      'apptsNeedResult', (select count(*) from appts where scheduled_at < now() - interval '1 hour' and scheduled_at >= now() - interval '30 days' and status in ('scheduled','rescheduled')),
      'handoffs', (select count(*) from handoffs h where h.acknowledged_at is null and (v_scope is null or h.to_user_id = any(v_scope))),
      'tasksOverdue', (select count(*) from tasks t where t.assignee_id = uid and t.status = 'open' and t.due_at < now()),
      'unread', (select count(*) from notifications n where n.user_id = uid and n.read_at is null)),
    'upcoming', case when see_names then (select coalesce(jsonb_agg(x order by x->>'at'), '[]') from (
        select jsonb_build_object('contactId', id, 'name', full_name, 'at', next_call_at) x
        from mine where own and queue_state = 'recall' and next_call_at < d0 + interval '1 day'
        order by next_call_at limit 5) z) else '[]'::jsonb end,
    'apptsTodayList', (select coalesce(jsonb_agg(x order by x->>'at'), '[]') from (
        select jsonb_build_object('id', a.id, 'at', a.scheduled_at, 'method', a.method, 'status', a.status,
          'name', case when see_names then c.full_name end, 'advisor', u.name) x
        from appts a join contacts c on c.id = a.contact_id left join users u on u.id = a.advisor_user_id
        where a.scheduled_at >= d0 and a.scheduled_at < d0 + interval '1 day' and a.status in ('scheduled','rescheduled','done')
        order by a.scheduled_at limit 6) z)
  ) into res;
  return res;
end $$;

revoke all on function home_summary(jsonb) from public, anon;
grant execute on function home_summary(jsonb) to authenticated;
