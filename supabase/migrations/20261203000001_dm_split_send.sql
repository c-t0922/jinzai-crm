-- =====================================================================
-- P2-DM-14 DM を「条件に合う全員」に、何日かに分けて送り切る（2026-12-03 社長指示）
--  * 配信の作成時に、条件に合う送れる人を全員（上限 30,000 人。超えるときは画面で作成させない）確定させ、その人数を target_count に保存する。
--  * 送信は「今回送信する人数」を決めて何回でも追加配信できる。送るのは未送信（queued）の人だけ。
--  * 残り配信可能人数 ＝ 配信対象者数 − 配信成功済みのユニーク人数 − 送れない人（送信直前に配信停止・許諾取り消し等で除外／結果不明）。
--    送れない人がいなければ「対象者数 − 配信成功数」と同じ。0 人になった時点で「配信完了」。
--  * 送信に失敗した人は配信済みに含めず、「失敗した人に再送」で未送信に戻せる（3 回まで）。
--    「送信中」のまま 15 分止まった人は、実際は届いている可能性があるため二重送信を避けて再送しない（結果不明）。
--  * 重複送信の防止（DB 側）：
--     - (campaign_id, contact_id) のユニーク制約（既存）で、同じ配信に同じ人は 1 行しか作れない
--     - 下のトリガーで状態の移り方を固定し、送信成功（sent）の行は二度と送信中・未送信に戻せない
--     - 取り出しは配信の行ロック＋ FOR UPDATE SKIP LOCKED で、同時に押しても同じ人を 2 回取り出さない
--  * 状態の名前は既存のまま（queued＝未送信・sending＝送信処理中・sent＝送信成功・failed＝送信失敗・skipped＝除外）。
-- =====================================================================

alter table dm_recipients add column if not exists attempt_count integer not null default 0;
-- 送信成功の行には必ず送信日時がある（既存の行は検証しない）
alter table dm_recipients add constraint dm_recipients_sent_at_check check (status <> 'sent' or sent_at is not null) not valid;

-- 状態の移り方を固定（同じ人への同じ配信の二重送信を DB でも防ぐ）
--  queued  → sending（取り出し）／ skipped（送信直前の再確認で除外）
--  sending → sent ／ failed
--  failed  → queued（再送。結果不明・3 回失敗は不可）
--  sent・skipped からはどこにも移らない
create or replace function dm_recipients_status_guard() returns trigger
language plpgsql as $$
begin
  if old.status = new.status then return new; end if;
  if (old.status = 'queued' and new.status in ('sending', 'skipped'))
     or (old.status = 'sending' and new.status in ('sent', 'failed'))
     or (old.status = 'failed' and new.status = 'queued'
         and old.error_code is distinct from 'unknown_timeout' and old.attempt_count < 3) then
    return new;
  end if;
  raise exception 'DM_STATUS_TRANSITION: % -> %', old.status, new.status using errcode = '23514';
end $$;
drop trigger if exists dm_recipients_status_guard on dm_recipients;
create trigger dm_recipients_status_guard before update of status on dm_recipients
  for each row execute function dm_recipients_status_guard();

-- 再送できる失敗か（結果不明・3 回失敗は再送しない）
create or replace function dm_retryable(p_status text, p_error text, p_attempts int) returns boolean
language sql immutable as $$
  select p_status = 'failed' and p_error is distinct from 'unknown_timeout' and coalesce(p_attempts, 0) < 3
$$;

-- 配信が終わったか（未送信・送信中・再送できる失敗が残っていない）。終わっていれば「配信完了」にする
create or replace function dm_campaign_settle(p_campaign uuid) returns boolean
language plpgsql security definer set search_path = public as $$
declare left_n int;
begin
  select count(*) into left_n from dm_recipients
  where campaign_id = p_campaign and (status in ('queued', 'sending') or dm_retryable(status, error_code, attempt_count));
  if left_n = 0 then
    update dm_campaigns set status = 'done' where id = p_campaign and status <> 'done';
    return true;
  end if;
  return false;
end $$;
revoke execute on function dm_campaign_settle(uuid) from public, anon, authenticated;

-- ---------- 対象者の条件 ----------
-- 他の配信とのかぶり：反応済み／他の配信で送信成功から N 日以内／進行中の配信で未送信・送信中・再送待ち の人は除く
-- （NOT IN にして、除く人の一覧をハッシュで 1 回だけ作る。相関 EXISTS だと顧客 1 人ごとに配信履歴を読み直して遅くなる）
create or replace function dm_eligible_sql(p_interval_days int, p_channel text default 'email') returns text
language sql immutable as $$
  select format($q$c.deleted_at is null and c.consent_status = 'granted' and not c.is_suppressed and dm_name_ok(c.last_name) and %s
    and c.id not in (select r.contact_id from dm_recipients r join dm_campaigns m on m.id = r.campaign_id
                     where r.response is not null
                        or (r.status = 'sent' and r.sent_at > now() - make_interval(days => %s))
                        or (r.status in ('queued', 'sending', 'failed') and m.status <> 'done'))$q$,
    case when p_channel = 'sms' then
      $c$exists(select 1 from contact_phones p where p.contact_id = c.id and p.is_valid and p.phone_e164 ~ '^\+81[789]0[0-9]{8}$'
                and not exists(select 1 from dm_optouts o where o.phone_hash = p.phone_hash))$c$
    else
      $c$c.email_normalized is not null and c.email_normalized like '%%_@_%%'
         and not exists(select 1 from dm_optouts o where o.email_hash = email_hash(c.email_normalized))$c$
    end,
    greatest(coalesce(p_interval_days, 30), 0))
$$;

-- 対象者数（20261201000005 と同じ。かぶりの条件だけ上に合わせる）
create or replace function dm_preview(p_filter jsonb, p_channel text default 'email') returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
declare
  res jsonb;
  s jsonb := rule('dm_settings');
  interval_days int := greatest(coalesce((s->>'resend_interval_days')::int, 30), 0);
  dest_cte text;
  dest_join text;
  has_dest text;
  dest_ok text;
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if p_channel not in ('email', 'sms') then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;

  if p_channel = 'sms' then
    dest_cte := $c$, dm_dest as (
        select distinct p.contact_id from contact_phones p
        where p.is_valid and p.phone_e164 ~ '^\+81[789]0[0-9]{8}$'),
      dm_all_out as (
        select p.contact_id from dm_optouts o join contact_phones p on p.phone_hash = o.phone_hash
        where p.is_valid and p.phone_e164 ~ '^\+81[789]0[0-9]{8}$'
        group by p.contact_id
        having count(distinct p.id) = (select count(*) from contact_phones q
          where q.contact_id = p.contact_id and q.is_valid and q.phone_e164 ~ '^\+81[789]0[0-9]{8}$'))$c$;
    dest_join := 'left join dm_dest d on d.contact_id = c.id left join dm_all_out x on x.contact_id = c.id';
    has_dest := '(d.contact_id is not null)';
    dest_ok := '(d.contact_id is not null and x.contact_id is null)';
  else
    dest_cte := '';
    dest_join := '';
    has_dest := $c$coalesce(c.email_normalized like '%%_@_%%', false)$c$;
    dest_ok := $c$(coalesce(c.email_normalized like '%%_@_%%', false)
                  and not exists(select 1 from dm_optouts o where o.email_hash = email_hash(c.email_normalized)))$c$;
  end if;

  execute format($q$
    with dm_blocked as (
      select distinct r.contact_id from dm_recipients r
      left join dm_campaigns m on m.id = r.campaign_id
      where r.response is not null
         or (r.status = 'sent' and r.sent_at > now() - make_interval(days => %s))
         or (r.status in ('queued', 'sending', 'failed') and m.status <> 'done')
    ) %s
    select jsonb_build_object(
      'matched', count(*),
      'eligible', count(*) filter (where c.consent_status = 'granted' and not c.is_suppressed and dm_name_ok(c.last_name)
                                     and %s and b.contact_id is null),
      'excludedConsent', count(*) filter (where c.consent_status <> 'granted'),
      'excludedSuppressed', count(*) filter (where c.consent_status = 'granted' and c.is_suppressed),
      'excludedNoEmail', count(*) filter (where c.consent_status = 'granted' and not c.is_suppressed and not %s),
      'excludedNoName', count(*) filter (where c.consent_status = 'granted' and not c.is_suppressed and %s and not dm_name_ok(c.last_name)))
    from contacts c
    left join dm_blocked b on b.contact_id = c.id
    %s
    where c.deleted_at is null and %s $q$,
    interval_days, dest_cte, dest_ok, has_dest, has_dest, dest_join, compile_filter(p_filter)) into res;

  return res || jsonb_build_object('excludedOther', (res->>'matched')::int - (res->>'eligible')::int
    - (res->>'excludedConsent')::int - (res->>'excludedSuppressed')::int - (res->>'excludedNoEmail')::int - (res->>'excludedNoName')::int);
end $$;

-- ---------- 配信の作成：条件に合う送れる人を全員（上限 30,000 人）確定させる ----------
-- p_limit は上限（画面からは 30000 を渡し、条件に合う人が 30,000 人を超えるときは画面で作成できないようにする）
create or replace function dm_campaign_create(p_name text, p_subject text, p_body text, p_filter jsonb, p_limit int, p_channel text default 'email')
returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare uid uuid := require_user(); cid uuid; n int; s jsonb := rule('dm_settings');
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if coalesce(trim(p_name), '') = '' or coalesce(trim(p_body), '') = '' or p_channel not in ('email', 'sms')
     or (p_channel = 'email' and coalesce(trim(p_subject), '') = '')
     or (p_channel = 'sms' and char_length(p_body) > 300)
     or p_limit is null or p_limit < 1 or p_limit > 30000 then
    raise exception 'VALIDATION_ERROR' using errcode = '22023';
  end if;
  insert into dm_campaigns(name, channel, subject, body, filter_definition, created_by)
  values (trim(p_name), p_channel, coalesce(nullif(trim(p_subject), ''), 'SMS'), p_body, coalesce(p_filter, '{}'), uid) returning id into cid;
  -- 同じ配信で同じ人を 2 回作らない（ユニーク制約。条件が重なっても 1 行）
  execute format($q$
    insert into dm_recipients(campaign_id, contact_id, token)
    select %L, c.id, translate(encode(extensions.gen_random_bytes(18), 'base64'), '+/', '-_')
    from contacts c where %s and %s
    order by c.first_inquiry_at desc nulls last, c.id
    limit %s
    on conflict (campaign_id, contact_id) do nothing $q$,
    cid, dm_eligible_sql((s->>'resend_interval_days')::int, p_channel), compile_filter(p_filter), p_limit);
  get diagnostics n = row_count;
  update dm_campaigns set target_count = n, status = case when n = 0 then 'done' else 'ready' end where id = cid;
  perform write_audit('dm.campaign_create', 'dm_campaign', cid::text, jsonb_build_object('targets', n, 'channel', p_channel, 'filter', p_filter));
  return cid;
end $$;

-- 「再開」は送るものが残っているときだけ。残っていなければ配信完了のまま
create or replace function dm_campaign_set_status(p_campaign uuid, p_status text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if p_status not in ('ready', 'paused', 'done') then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;
  update dm_campaigns set status = p_status where id = p_campaign;
  if p_status = 'ready' then perform dm_campaign_settle(p_campaign); end if;
  perform write_audit('dm.campaign_status', 'dm_campaign', p_campaign::text, jsonb_build_object('status', p_status));
end $$;

-- ---------- 送信前の共通処理：止まった送信中を結果不明に、送れなくなった人を除外に ----------
create or replace function dm_prepare_claim(p_campaign uuid, p_channel text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare s jsonb := rule('dm_settings'); interval_days int := greatest(coalesce((s->>'resend_interval_days')::int, 30), 0);
begin
  -- 15 分以上「送信中」のまま（処理が途中で止まった）は、二重送信を避けるため再送せず「結果不明」にする
  update dm_recipients set status = 'failed', error_code = 'unknown_timeout'
  where campaign_id = p_campaign and status = 'sending' and claimed_at < now() - interval '15 minutes';
  -- 送信直前の再確認（許諾・架電禁止・宛先・配信停止・他の配信で最近送った）
  update dm_recipients r set status = 'skipped',
    error_code = case when exists(select 1 from dm_recipients o where o.contact_id = r.contact_id and o.campaign_id <> r.campaign_id
                                   and o.status = 'sent' and o.sent_at > now() - make_interval(days => interval_days))
                      then 'recently_sent' else 'not_eligible' end
  from contacts c
  where r.campaign_id = p_campaign and r.status = 'queued' and c.id = r.contact_id
    and (c.deleted_at is not null or c.consent_status <> 'granted' or c.is_suppressed
         or (p_channel = 'email' and (c.email_normalized is null
             or exists(select 1 from dm_optouts o where o.email_hash = email_hash(c.email_normalized))))
         or (p_channel = 'sms' and dm_sms_phone(c.id) is null)
         or exists(select 1 from dm_recipients o where o.contact_id = r.contact_id and o.campaign_id <> r.campaign_id
                   and o.status = 'sent' and o.sent_at > now() - make_interval(days => interval_days)));
end $$;
revoke execute on function dm_prepare_claim(uuid, text) from public, anon, authenticated;

-- メール：未送信の人だけを取り出す（1 日の上限内・1 回最大 50）。取り出した行は送信中になり、他の処理からは取り出せない
create or replace function dm_claim_batch(p_campaign uuid, p_limit int) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare s jsonb := rule('dm_settings'); room int; res jsonb; camp dm_campaigns;
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if coalesce(s->>'sender_name', '') = '' or coalesce(s->>'sender_email', '') = '' or coalesce(s->>'sender_address', '') = ''
     or coalesce(s->>'sender_contact', '') = '' then
    raise exception 'SENDER_NOT_SET' using errcode = '22023';
  end if;
  -- 配信の行をロック：同じ配信の取り出しは 1 つずつ順番に行う
  select * into camp from dm_campaigns where id = p_campaign for update;
  if camp.id is null then raise exception 'NOT_FOUND' using errcode = 'P0002'; end if;
  if camp.channel <> 'email' then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;
  if camp.status <> 'ready' then return jsonb_build_object('items', '[]'::jsonb, 'reason', camp.status); end if;
  room := least(greatest(coalesce(p_limit, 0), 0), 50, greatest((s->>'daily_limit')::int - dm_sent_today(), 0));
  if room = 0 then return jsonb_build_object('items', '[]'::jsonb, 'reason', 'daily_limit'); end if;

  perform dm_prepare_claim(p_campaign, 'email');

  with picked as (
    select r.id from dm_recipients r where r.campaign_id = p_campaign and r.status = 'queued'
    order by r.created_at, r.id limit room for update skip locked
  ), upd as (
    update dm_recipients r set status = 'sending', claimed_at = now(), attempt_count = r.attempt_count + 1
    from picked where r.id = picked.id and r.status = 'queued' returning r.id, r.token, r.contact_id
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', u.id, 'token', u.token, 'email', c.email_normalized, 'lastName', c.last_name)), '[]')
  into res from upd u join contacts c on c.id = u.contact_id;

  if jsonb_array_length(res) = 0 then
    if dm_campaign_settle(p_campaign) then return jsonb_build_object('items', '[]'::jsonb, 'reason', 'done'); end if;
    return jsonb_build_object('items', '[]'::jsonb, 'reason',
      case when exists(select 1 from dm_recipients where campaign_id = p_campaign and status = 'queued') then 'busy' else 'failed_left' end);
  end if;
  perform write_audit('dm.send_batch', 'dm_campaign', p_campaign::text, jsonb_build_object('count', jsonb_array_length(res)));
  return jsonb_build_object('items', res, 'reason', null);
end $$;

-- SMS：端末ごとの 1 日上限内で、端末ごと p_per_call 件まで。p_max で今回の残り件数を超えないようにする
drop function if exists dm_claim_sms_batch(uuid, text[], int);
create or replace function dm_claim_sms_batch(p_campaign uuid, p_devices text[], p_per_call int default 1, p_max int default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare s jsonb := rule('dm_settings'); camp dm_campaigns; cap int; dev text; room int; sent jsonb; res jsonb := '[]'; part jsonb;
        total_room int := 0; budget int := greatest(coalesce(p_max, 1000), 0);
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
  perform write_audit('dm.send_batch', 'dm_campaign', p_campaign::text, jsonb_build_object('count', jsonb_array_length(res), 'channel', 'sms'));
  return jsonb_build_object('items', res, 'reason', null);
end $$;

-- 送信結果の記録（送信中の行だけ更新＝同じ結果を 2 回送っても変わらない）。最後の 1 人を送り終えたら配信完了にする
create or replace function dm_record_results(p_results jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare n int; cid uuid;
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if jsonb_typeof(p_results) <> 'array' or jsonb_array_length(p_results) > 100 then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;
  update dm_recipients r set
    status = case when x.ok then 'sent' else 'failed' end,
    sent_at = case when x.ok then now() end,
    provider = left(x.provider, 20), provider_message_id = left(x."messageId", 200), error_code = left(x."errorCode", 40)
  from jsonb_to_recordset(p_results) as x(id uuid, ok boolean, provider text, "messageId" text, "errorCode" text)
  where r.id = x.id and r.status = 'sending';
  get diagnostics n = row_count;
  for cid in select distinct r.campaign_id from dm_recipients r
             where r.id in (select (e->>'id')::uuid from jsonb_array_elements(p_results) e) loop
    perform dm_campaign_settle(cid);
  end loop;
  return n;
end $$;

-- 失敗した人を未送信に戻す（再送）。結果不明・3 回失敗した人は戻さない
create or replace function dm_campaign_retry_failed(p_campaign uuid) returns int
language plpgsql security definer set search_path = public as $$
declare n int; camp dm_campaigns;
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  select * into camp from dm_campaigns where id = p_campaign for update;
  if camp.id is null then raise exception 'NOT_FOUND' using errcode = 'P0002'; end if;
  update dm_recipients set status = 'queued'
  where campaign_id = p_campaign and dm_retryable(status, error_code, attempt_count);
  get diagnostics n = row_count;
  if n > 0 and camp.status = 'done' then update dm_campaigns set status = 'ready' where id = p_campaign; end if;
  perform write_audit('dm.retry_failed', 'dm_campaign', p_campaign::text, jsonb_build_object('count', n));
  return n;
end $$;

-- ---------- 集計 ----------
create or replace function dm_campaign_stats(p_campaign uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare res jsonb;
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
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

-- 日ごと（日本時間）の送信結果：何日かに分けて送った経過
create or replace function dm_campaign_rounds(p_campaign uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare res jsonb;
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(row_to_json(t) order by t.day desc), '[]') into res from (
    select (coalesce(r.sent_at, r.claimed_at) at time zone 'Asia/Tokyo')::date as day,
           count(*) filter (where r.status = 'sent') as sent,
           count(*) filter (where r.status = 'failed') as failed
    from dm_recipients r
    where r.campaign_id = p_campaign and r.status in ('sent', 'failed') and coalesce(r.sent_at, r.claimed_at) is not null
    group by 1
    order by 1 desc
    limit 60) t;
  return res;
end $$;

revoke execute on function dm_claim_sms_batch(uuid, text[], int, int), dm_campaign_retry_failed(uuid), dm_campaign_rounds(uuid),
  dm_retryable(text, text, int) from public, anon;
grant execute on function dm_claim_sms_batch(uuid, text[], int, int), dm_campaign_retry_failed(uuid), dm_campaign_rounds(uuid),
  dm_retryable(text, text, int) to authenticated;
