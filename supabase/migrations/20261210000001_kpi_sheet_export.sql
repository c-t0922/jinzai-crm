-- P2-KPI-01 KPI を毎晩 Google スプレッドシートへ書き出す（docs/19_kpi_spreadsheet.md）
-- スプレッドシート側の Apps Script（社長の Google アカウント）が毎晩 CRM に取りに来る「取りに来る方式」。
-- 返すのは日ごとの件数・金額の集計値だけ。氏名・電話番号・メール・顧客 ID・担当者名などは一切返さない。
-- 鍵は SMS 返信の受け取り（dm_sms_webhook）と同じく、ハッシュだけを DB に保存する。

insert into call_rules(key, value, description) values
  ('kpi_sheet_export', '{"key_hash":""}', 'KPI のスプレッドシート書き出し用の鍵（ハッシュのみ）と最終取得日時')
on conflict (key) do nothing;

-- 鍵の発行（管理者のみ）。鍵そのものは画面に 1 回だけ表示し、DB にはハッシュだけを残す
create or replace function kpi_sheet_key_set(p_key_hash text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_role('admin') then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if p_key_hash !~ '^[0-9a-f]{64}$' then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;
  update call_rules set value = jsonb_build_object('key_hash', p_key_hash, 'set_at', now()), updated_by = app_user_id(), updated_at = now()
  where key = 'kpi_sheet_export';
  perform write_audit('kpi.sheet_key', 'call_rules', 'kpi_sheet_export', null);
end $$;

-- 書き出しの停止（管理者のみ）。鍵を消すと Apps Script からの取得はすべて断られる
create or replace function kpi_sheet_key_clear() returns void
language plpgsql security definer set search_path = public as $$
begin
  if not has_role('admin') then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  update call_rules set value = jsonb_build_object('key_hash', '', 'cleared_at', now()), updated_by = app_user_id(), updated_at = now()
  where key = 'kpi_sheet_export';
  perform write_audit('kpi.sheet_key_clear', 'call_rules', 'kpi_sheet_export', null);
end $$;

/**
 * 日ごと（JST）の KPI（組織全体）。鍵が一致したときだけ返す。未ログインの Apps Script から呼ばれる。
 * 期間は最大 92 日。結果は {ok, days:[…], month:{…}, snapshot:{…}}。
 */
create or replace function kpi_sheet_daily(p_key text, p_from date, p_to date) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  h text := rule('kpi_sheet_export')->>'key_hash';
  today date := (now() at time zone 'Asia/Tokyo')::date;
  f date := p_from;
  t date := p_to;
  t0 timestamptz;
  t1 timestamptz;
  m0 timestamptz := date_trunc('month', now() at time zone 'Asia/Tokyo') at time zone 'Asia/Tokyo';
  ym text := to_char(now() at time zone 'Asia/Tokyo', 'YYYY-MM');
  res jsonb;
begin
  if coalesce(h, '') = '' or p_key is null or encode(extensions.digest(p_key, 'sha256'), 'hex') <> h then
    return jsonb_build_object('ok', false, 'error', 'unauthorized');
  end if;
  if f is null or t is null or f > t or t > today or t - f > 91 then
    return jsonb_build_object('ok', false, 'error', 'range');
  end if;
  t0 := f::timestamp at time zone 'Asia/Tokyo';
  t1 := (t + 1)::timestamp at time zone 'Asia/Tokyo';

  with
  days as (select d::date as d from generate_series(f, t, interval '1 day') d),
  c as (
    select (started_at at time zone 'Asia/Tokyo')::date d, count(*) calls, count(distinct contact_id) uniq,
           count(*) filter (where answered_at is not null) answered,
           coalesce(sum(duration_sec) filter (where answered_at is not null), 0) talk_sec
    from call_logs where started_at >= t0 and started_at < t1 and status <> 'canceled' group by 1
  ),
  r as (
    select (call_started_at at time zone 'Asia/Tokyo')::date d, count(*) filter (where is_connected) connects,
           count(*) filter (where result_code = 'appointment') appts
    from call_results where call_started_at >= t0 and call_started_at < t1 group by 1
  ),
  a as (
    select (scheduled_at at time zone 'Asia/Tokyo')::date d, count(*) filter (where status <> 'canceled') scheduled,
           count(*) filter (where status = 'done') done
    from appointments where scheduled_at >= t0 and scheduled_at < t1 group by 1
  ),
  iv as (select (held_at at time zone 'Asia/Tokyo')::date d, count(*) n from interviews where held_at >= t0 and held_at < t1 group by 1),
  ds as (select (sent_at at time zone 'Asia/Tokyo')::date d, count(*) n from dm_recipients where status = 'sent' and sent_at >= t0 and sent_at < t1 group by 1),
  dop as (select (opened_at at time zone 'Asia/Tokyo')::date d, count(*) n from dm_recipients where opened_at >= t0 and opened_at < t1 group by 1),
  dr as (
    select (responded_at at time zone 'Asia/Tokyo')::date d,
           count(*) filter (where response in ('call_wanted', 'replied') or booked_slot is not null) positive,
           count(*) filter (where response = 'opt_out') opt_out
    from dm_recipients where responded_at >= t0 and responded_at < t1 group by 1
  ),
  si as (select (created_at at time zone 'Asia/Tokyo')::date d, count(*) n from sms_messages where direction = 'in' and created_at >= t0 and created_at < t1 group by 1),
  pl as (select (offer_accepted_at at time zone 'Asia/Tokyo')::date d, count(*) n from placements where offer_accepted_at >= t0 and offer_accepted_at < t1 group by 1),
  rv as (
    select (confirmed_at at time zone 'Asia/Tokyo')::date d, coalesce(sum(amount), 0) amount
    from revenues where confirmed_at >= t0 and confirmed_at < t1 and status <> 'refunded' group by 1
  )
  select jsonb_build_object(
    'ok', true,
    'from', f, 'to', t,
    'days', (select coalesce(jsonb_agg(jsonb_build_object(
        'date', to_char(days.d, 'YYYY-MM-DD'),
        'calls', coalesce(c.calls, 0), 'uniqueContacts', coalesce(c.uniq, 0),
        'connects', coalesce(r.connects, 0), 'appointments', coalesce(r.appts, 0),
        'talkMinutes', round(coalesce(c.talk_sec, 0) / 60.0),
        'apptScheduled', coalesce(a.scheduled, 0), 'apptDone', coalesce(a.done, 0),
        'interviews', coalesce(iv.n, 0),
        'dmSent', coalesce(ds.n, 0), 'dmOpened', coalesce(dop.n, 0),
        'dmPositive', coalesce(dr.positive, 0), 'dmOptOut', coalesce(dr.opt_out, 0),
        'smsReceived', coalesce(si.n, 0),
        'offersAccepted', coalesce(pl.n, 0), 'revenueConfirmed', coalesce(rv.amount, 0)
      ) order by days.d), '[]'::jsonb)
      from days
      left join c using (d) left join r using (d) left join a using (d) left join iv using (d)
      left join ds using (d) left join dop using (d) left join dr using (d) left join si using (d)
      left join pl using (d) left join rv using (d)),
    -- 今月（JST）の累計と目標（組織全体）
    'month', jsonb_build_object(
      'period', ym,
      'calls', (select count(*) from call_logs where started_at >= m0 and status <> 'canceled'),
      'connects', (select count(*) from call_results where call_started_at >= m0 and is_connected),
      'appointments', (select count(*) from call_results where call_started_at >= m0 and result_code = 'appointment'),
      'revenue', (select coalesce(sum(amount), 0) from revenues where confirmed_at >= m0 and status <> 'refunded'),
      'goals', (select coalesce(jsonb_object_agg(metric, total), '{}'::jsonb) from (
          select metric, sum(target_value) total from goals where period = ym and scope = 'org' group by metric) g)),
    -- 書き出した時点の残り件数
    'snapshot', (select jsonb_build_object('at', now(), 'callable', count(*) filter (where callable),
        'untouchedCallable', count(*) filter (where callable and call_count = 0 and queue_state = 'new'))
        from contacts where deleted_at is null)
  ) into res;

  update call_rules set value = value || jsonb_build_object('last_fetched_at', now(), 'last_range', jsonb_build_array(f, t))
  where key = 'kpi_sheet_export';
  return res;
end $$;

revoke all on function kpi_sheet_key_set(text), kpi_sheet_key_clear(), kpi_sheet_daily(text, date, date) from public, anon;
grant execute on function kpi_sheet_key_set(text), kpi_sheet_key_clear() to authenticated;
grant execute on function kpi_sheet_daily(text, date, date) to anon, authenticated;
