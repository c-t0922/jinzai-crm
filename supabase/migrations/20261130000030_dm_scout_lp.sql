-- =====================================================================
-- DM（スカウト風）→ 一人ひとり専用の予約ページ（カレンダー付き）→ 見た人・予約した人に架電（2026-11-30、社長指示 P2-DM-03）
--  * 専用ページ（/r/[token]）に宛名（姓のみ）を表示する。リンクは推測できないトークン。電話番号・メール・名・住所は表示しない。
--  * 「開封」はメール・SMS 本体では正確に測れないため、専用ページの表示（画面で JavaScript が動いたとき）で記録する。
--    SMS・メールのリンク先読み（プレビュー・安全確認）はページを取得するだけで JavaScript を動かさないため、開封に数えない。
--  * カレンダーの受付枠（曜日・時間・1 枠の人数・何日先まで・案内の有効期限）は設定で変更できる（仮仕様 E20）。
--  * 予約した人は「DMの反応＝電話希望」になり、顧客の次回架電日時（next_call_at）を予約日時にする（架電センターに予約時刻から出る）。
--    割り当てロジック自体は変更しない。
-- =====================================================================

alter table dm_recipients add column opened_at timestamptz;
alter table dm_recipients add column last_opened_at timestamptz;
alter table dm_recipients add column open_count integer not null default 0;
alter table dm_recipients add column booked_slot timestamptz;
alter table dm_recipients add column career_timing text check (career_timing in ('asap', 'within_3m', 'if_good', 'info_only'));
alter table dm_recipients add column customer_note text check (char_length(customer_note) <= 300);
create index dm_recipients_booked_idx on dm_recipients(booked_slot) where booked_slot is not null;
create index dm_recipients_opened_idx on dm_recipients(campaign_id, opened_at) where opened_at is not null;

insert into call_rules(key, value, description) values
  ('dm_booking', '{"weekdays":[1,2,3,4,5],"start_hour":10,"end_hour":19,"slot_minutes":60,"capacity":2,"days_ahead":14,"lead_hours":2,"valid_days":14}',
   'DM 専用ページの予約カレンダー（受付曜日 1=月〜7=日・時間・1 枠の人数・何日先まで・直前何時間前まで・案内の有効日数 0=期限なし）')
on conflict (key) do nothing;

-- 受付枠の設定（管理者・PM）
create or replace function dm_booking_update(p jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare wd jsonb;
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  wd := coalesce((select jsonb_agg(distinct x::int order by x::int) from jsonb_array_elements_text(p->'weekdays') x where x ~ '^[1-7]$'), '[]');
  if jsonb_typeof(p) <> 'object' or jsonb_array_length(wd) = 0
     or coalesce((p->>'start_hour')::int, -1) not between 0 and 23
     or coalesce((p->>'end_hour')::int, -1) not between 1 and 24
     or (p->>'end_hour')::int <= (p->>'start_hour')::int
     or coalesce((p->>'slot_minutes')::int, 0) not in (15, 30, 60, 90, 120)
     or coalesce((p->>'capacity')::int, 0) not between 1 and 50
     or coalesce((p->>'days_ahead')::int, 0) not between 1 and 60
     or coalesce((p->>'lead_hours')::int, -1) not between 0 and 72
     or coalesce((p->>'valid_days')::int, -1) not between 0 and 365 then
    raise exception 'VALIDATION_ERROR' using errcode = '22023';
  end if;
  update call_rules set value = jsonb_build_object(
      'weekdays', wd, 'start_hour', (p->>'start_hour')::int, 'end_hour', (p->>'end_hour')::int,
      'slot_minutes', (p->>'slot_minutes')::int, 'capacity', (p->>'capacity')::int, 'days_ahead', (p->>'days_ahead')::int,
      'lead_hours', (p->>'lead_hours')::int, 'valid_days', (p->>'valid_days')::int),
    updated_by = app_user_id(), updated_at = now()
  where key = 'dm_booking';
  perform write_audit('dm.booking_settings', 'call_rules', 'dm_booking', null);
end $$;

-- 予約できる枠の一覧（日本時間の日ごと）。p_keep は本人がすでに予約している枠（満席でも選択中として返す）
create or replace function dm_booking_slots(p_keep timestamptz default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  b jsonb := coalesce(rule('dm_booking'), '{}');
  today date := (now() at time zone 'Asia/Tokyo')::date;
  d date; t timestamptz; res jsonb := '[]'; day_slots jsonb; used int; m int;
  sm int := coalesce((b->>'slot_minutes')::int, 60);
  cap int := coalesce((b->>'capacity')::int, 2);
  earliest timestamptz := now() + make_interval(hours => coalesce((b->>'lead_hours')::int, 2));
begin
  for i in 0 .. coalesce((b->>'days_ahead')::int, 14) loop
    d := today + i;
    continue when not coalesce(b->'weekdays', '[1,2,3,4,5]') @> to_jsonb(extract(isodow from d)::int);
    day_slots := '[]';
    m := coalesce((b->>'start_hour')::int, 10) * 60;
    while m + sm <= coalesce((b->>'end_hour')::int, 19) * 60 loop
      t := (d + make_interval(mins => m))::timestamp at time zone 'Asia/Tokyo';
      if t >= earliest then
        select count(*) into used from dm_recipients where booked_slot = t and response = 'call_wanted';
        day_slots := day_slots || jsonb_build_object('at', t, 'ok', used < cap or t = p_keep, 'left', greatest(cap - used, 0));
      end if;
      m := m + sm;
    end loop;
    if jsonb_array_length(day_slots) > 0 then
      res := res || jsonb_build_object('date', d, 'slots', day_slots);
    end if;
  end loop;
  return res;
end $$;
revoke execute on function dm_booking_slots(timestamptz) from public, anon, authenticated;

-- 案内の有効期限（送信日 + valid_days。0 なら期限なし）
create or replace function dm_offer_expires(r dm_recipients) returns timestamptz
language sql stable security definer set search_path = public as $$
  select case when coalesce((rule('dm_booking')->>'valid_days')::int, 14) = 0 then null
    else (((coalesce(r.sent_at, r.created_at) at time zone 'Asia/Tokyo')::date
           + coalesce((rule('dm_booking')->>'valid_days')::int, 14) + 1)::timestamp at time zone 'Asia/Tokyo') end
$$;
revoke execute on function dm_offer_expires(dm_recipients) from public, anon, authenticated;

-- ---------- 本人の専用ページ（未ログイン） ----------
-- 宛名として姓だけを返す（リンクが転送されても、電話番号・メール・名・住所は分からない）
create or replace function dm_reply_view(p_token text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare r dm_recipients; s jsonb := rule('dm_settings'); ln text; exp timestamptz;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{20,40}$' then return null; end if;
  select * into r from dm_recipients where token = p_token;
  if r.id is null then return null; end if;
  select nullif(trim(c.last_name), '') into ln from contacts c where c.id = r.contact_id and c.deleted_at is null;
  exp := dm_offer_expires(r);
  return jsonb_build_object('response', r.response, 'preferredTime', r.preferred_time,
    'lastName', ln, 'bookedSlot', r.booked_slot, 'careerTiming', r.career_timing,
    'expiresAt', exp, 'expired', exp is not null and exp <= now(),
    'slots', case when exp is not null and exp <= now() then '[]'::jsonb else dm_booking_slots(r.booked_slot) end,
    'senderName', s->>'sender_name', 'senderContact', s->>'sender_contact', 'senderAddress', s->>'sender_address');
end $$;

-- 専用ページが表示された（＝開封）を記録する。画面の JavaScript から呼ぶ（リンクの先読みでは呼ばれない）
create or replace function dm_mark_opened(p_token text) returns boolean
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{20,40}$' then return false; end if;
  update dm_recipients set opened_at = coalesce(opened_at, now()), last_opened_at = now(), open_count = least(open_count + 1, 10000)
  where token = p_token and status = 'sent';
  get diagnostics n = row_count;
  return n > 0;
end $$;

-- カレンダーから予約する。枠の人数を超えないよう、同じ枠の予約は順番に処理する
create or replace function dm_book(p_token text, p_slot timestamptz, p_timing text default null, p_note text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r dm_recipients; exp timestamptz; ok boolean;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{20,40}$' or p_slot is null then return jsonb_build_object('ok', false, 'reason', 'invalid'); end if;
  if p_timing is not null and p_timing not in ('asap', 'within_3m', 'if_good', 'info_only') then p_timing := null; end if;
  select * into r from dm_recipients where token = p_token for update;
  if r.id is null then return jsonb_build_object('ok', false, 'reason', 'invalid'); end if;
  exp := dm_offer_expires(r);
  if exp is not null and exp <= now() then return jsonb_build_object('ok', false, 'reason', 'expired'); end if;
  perform pg_advisory_xact_lock(hashtextextended('dm_booking:' || p_slot::text, 0));
  select coalesce(bool_or((x->>'ok')::boolean), false) into ok
  from jsonb_array_elements(dm_booking_slots(case when r.response = 'call_wanted' then r.booked_slot end)) d,
       jsonb_array_elements(d->'slots') x
  where (x->>'at')::timestamptz = p_slot;
  if not ok then return jsonb_build_object('ok', false, 'reason', 'full'); end if;

  update dm_recipients set response = 'call_wanted', preferred_time = null, booked_slot = p_slot,
    career_timing = p_timing, customer_note = nullif(left(trim(coalesce(p_note, '')), 300), ''),
    responded_at = now(), opened_at = coalesce(opened_at, now())
  where id = r.id;
  -- 予約の時刻から架電センターに出るようにする（架電中・アポ済み・終了の人は変えない）
  update contacts set next_call_at = p_slot
  where id = r.contact_id and queue_state in ('new', 'recall') and deleted_at is null;
  if r.response is distinct from 'call_wanted' or r.booked_slot is distinct from p_slot then
    perform dm_notify_managers(r.campaign_id, 'DMの専用ページから電話の予約がありました（'
      || to_char(p_slot at time zone 'Asia/Tokyo', 'FMMM/FMDD HH24:MI') || '）');
  end if;
  insert into audit_logs(actor_id, action, target_type, target_id, diff)
  values (null, 'dm.book', 'contact', r.contact_id::text, jsonb_build_object('slot', p_slot, 'timing', p_timing));
  return jsonb_build_object('ok', true, 'slot', p_slot);
end $$;

-- 日時を決めない反応・今は不要・配信停止（予約していた場合は取り消す）
create or replace function dm_reply_submit(p_token text, p_response text, p_preferred text default null, p_source text default 'link')
returns boolean language plpgsql security definer set search_path = public, extensions as $$
declare r dm_recipients;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{20,40}$' then return false; end if;
  if p_response not in ('call_wanted', 'not_interested', 'opt_out') then return false; end if;
  if p_preferred is not null and p_preferred not in ('weekday_day', 'weekday_evening', 'weekend', 'anytime') then p_preferred := null; end if;
  select * into r from dm_recipients where token = p_token for update;
  if r.id is null then return false; end if;
  update dm_recipients set response = p_response, preferred_time = case when p_response = 'call_wanted' then p_preferred end,
                           booked_slot = null, responded_at = now(), opened_at = coalesce(opened_at, now())
  where id = r.id;
  -- 予約で入れた次回架電日時は、予約の取り消しに合わせて外す（担当者が別の日時を入れていれば触らない）
  if r.booked_slot is not null then
    update contacts set next_call_at = null where id = r.contact_id and next_call_at = r.booked_slot;
  end if;
  if p_response in ('opt_out', 'not_interested') then
    perform dm_optout_contact(r.contact_id, case when p_source = 'one_click' then 'one_click' else 'link' end);
  end if;
  if p_response = 'call_wanted' and r.response is distinct from 'call_wanted' then
    perform dm_notify_managers(r.campaign_id, 'DMに「電話で話を聞きたい」の反応がありました');
  end if;
  insert into audit_logs(actor_id, action, target_type, target_id, diff)
  values (null, 'dm.reply', 'contact', r.contact_id::text, jsonb_build_object('response', p_response, 'source', p_source));
  return true;
end $$;

revoke execute on function dm_mark_opened(text), dm_book(text, timestamptz, text, text), dm_booking_update(jsonb) from public;
grant execute on function dm_reply_view(text), dm_reply_submit(text, text, text, text), dm_mark_opened(text), dm_book(text, timestamptz, text, text) to anon, authenticated;
grant execute on function dm_booking_update(jsonb) to authenticated;

-- ---------- 集計・反応した人 ----------
create or replace function dm_campaign_stats(p_campaign uuid default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare res jsonb;
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(row_to_json(t) order by t."createdAt" desc), '[]') into res from (
    select m.id, m.name, m.channel, m.subject, m.body, m.status, m.target_count as "targetCount", m.created_at as "createdAt",
           count(r.*) filter (where r.status = 'queued') as queued,
           count(r.*) filter (where r.status = 'sending') as sending,
           count(r.*) filter (where r.status = 'sent') as sent,
           count(r.*) filter (where r.status = 'failed') as failed,
           count(r.*) filter (where r.status = 'skipped') as skipped,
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

-- 反応した人＋専用ページを見ただけの人（予約が近い順 → 電話希望 → 返信 → ページを見た人）
drop function dm_responders(uuid, int);
create or replace function dm_responders(p_campaign uuid, p_limit int default 200) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare res jsonb;
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(row_to_json(t)), '[]') into res from (
    select c.id as "contactId", c.full_name as name, c.area_pref as pref, coalesce(r.response, 'opened') as response,
           r.preferred_time as "preferredTime", r.reply_text as "replyText", r.responded_at as "respondedAt",
           r.booked_slot as "bookedSlot", r.career_timing as "careerTiming", r.customer_note as "customerNote",
           r.opened_at as "openedAt", r.open_count as "openCount",
           c.queue_state as "queueState", c.callable,
           (select u.name from assignments a join users u on u.id = a.user_id where a.contact_id = c.id and a.released_at is null) as "assignee"
    from dm_recipients r join contacts c on c.id = r.contact_id
    where r.campaign_id = p_campaign and (r.response is not null or r.opened_at is not null)
    order by case when r.response = 'call_wanted' and r.booked_slot is not null then 0 when r.response = 'call_wanted' then 1
                  when r.response = 'replied' then 2 when r.response is null then 3 else 4 end,
             r.booked_slot nulls last, coalesce(r.responded_at, r.last_opened_at) desc
    limit least(greatest(coalesce(p_limit, 200), 1), 1000)) t;
  return res;
end $$;
revoke execute on function dm_responders(uuid, int) from public, anon;
grant execute on function dm_responders(uuid, int) to authenticated;

-- ---------- 条件ビルダー「DMの反応」に「専用ページを見た（未反応）」を追加 ----------
create or replace function compile_filter(f jsonb) returns text
language plpgsql immutable as $$
declare
  parts text[] := '{}'; r jsonb; fld text; opr text; v jsonb; col text; sql text; joiner text;
begin
  if f is null or f = '{}'::jsonb or f = 'null'::jsonb then return 'true'; end if;
  if f ? 'rules' then
    joiner := case lower(coalesce(f->>'op','and')) when 'or' then ' or ' else ' and ' end;
    for r in select * from jsonb_array_elements(f->'rules') loop
      parts := parts || compile_filter(r);
    end loop;
    if array_length(parts, 1) is null then return 'true'; end if;
    return '(' || array_to_string(parts, joiner) || ')';
  end if;

  fld := f->>'field'; opr := f->>'operator'; v := f->'value';
  col := case fld
    when 'first_inquiry_at' then 'c.first_inquiry_at'
    when 'area_pref' then 'c.area_pref'
    when 'gender' then 'coalesce(c.gender, ''unknown'')'
    when 'age' then '(extract(year from current_date)::int - c.birth_year)'
    when 'income_band' then 'coalesce(c.income_band, ''unknown'')'
    when 'employment' then 'coalesce(c.employment_type, ''unknown'')'
    when 'debt_band' then 'coalesce(c.debt_band, ''unknown'')'
    when 'primary_source' then 'c.primary_source'
    when 'call_count' then 'c.call_count'
    when 'last_called_at' then 'c.last_called_at'
    when 'last_call_result' then 'c.last_call_result'
    when 'job_change_intent' then 'c.job_change_intent'
    when 'queue_state' then 'c.queue_state::text'
    when 'consent_status' then 'c.consent_status::text'
    when 'is_suppressed' then 'c.is_suppressed'
    when 'callable' then 'c.callable'
    when 'owner_user_id' then 'c.owner_user_id::text'
    when 'tags' then 'c.tags'
    when 'assigned_user' then '(select a.user_id::text from assignments a where a.contact_id = c.id and a.released_at is null)'
    when 'handled' then '(c.call_count > 0)'
    -- 最新の DM 反応（call_wanted / replied / not_interested / opt_out）。反応なしで専用ページを見た人は opened、
    -- 送信済みで見ていない人は no_response、DM 未送信は none
    when 'dm_response' then '(select coalesce((select r.response from dm_recipients r where r.contact_id = c.id and r.response is not null order by r.responded_at desc limit 1), case when exists(select 1 from dm_recipients r where r.contact_id = c.id and r.opened_at is not null) then ''opened'' when exists(select 1 from dm_recipients r where r.contact_id = c.id and r.status = ''sent'') then ''no_response'' else ''none'' end))'
    else null end;
  if col is null then raise exception 'INVALID_FILTER_FIELD: %', fld using errcode = '22023'; end if;

  sql := case opr
    when 'in' then format('%s = any(%L::text[])', col, (select coalesce(array_agg(x), '{}') from jsonb_array_elements_text(v) x))
    when 'not_in' then format('(%s is null or not (%s = any(%L::text[])))', col, col, (select coalesce(array_agg(x), '{}') from jsonb_array_elements_text(v) x))
    when 'eq' then format('%s = %L', col, v #>> '{}')
    when 'gte' then format('%s >= %L', col, v #>> '{}')
    when 'lte' then format('%s <= %L', col, v #>> '{}')
    when 'between' then format('(%s >= %L and %s < (%L::date + 1))', col, v->>0, col, v->>1)
    when 'older_than_days' then format('(%s is null or %s < now() - make_interval(days => %s))', col, col, (v #>> '{}')::int)
    when 'within_days' then format('%s >= now() - make_interval(days => %s)', col, (v #>> '{}')::int)
    when 'is_null' then format('%s is null', col)
    when 'not_null' then format('%s is not null', col)
    when 'contains_any' then format('%s && %L::text[]', col, (select coalesce(array_agg(x), '{}') from jsonb_array_elements_text(v) x))
    else null end;
  if sql is null then raise exception 'INVALID_FILTER_OPERATOR: %', opr using errcode = '22023'; end if;
  return sql;
end $$;

-- ---------- 宛名（姓）を必ず入れる：姓が読めない人（記号だけ・空）は DM の対象から外す ----------
create or replace function dm_name_ok(p_last_name text) returns boolean
language sql immutable as $$
  select coalesce(p_last_name, '') ~ '[ぁ-んァ-ヶｦ-ﾟ一-龯々a-zA-ZＡ-Ｚａ-ｚ]'
$$;

create or replace function dm_eligible_sql(p_interval_days int, p_channel text default 'email') returns text
language sql immutable as $$
  select format($q$c.deleted_at is null and c.consent_status = 'granted' and not c.is_suppressed and dm_name_ok(c.last_name) and %s
    and not exists(select 1 from dm_recipients r where r.contact_id = c.id
                   and (r.response is not null or (r.status in ('queued', 'sending', 'sent') and r.created_at > now() - make_interval(days => %s))))$q$,
    case when p_channel = 'sms' then
      $c$exists(select 1 from contact_phones p where p.contact_id = c.id and p.is_valid and p.phone_e164 ~ '^\+81[789]0[0-9]{8}$'
                and not exists(select 1 from dm_optouts o where o.phone_hash = p.phone_hash))$c$
    else
      $c$c.email_normalized is not null and c.email_normalized like '%%_@_%%'
         and not exists(select 1 from dm_optouts o where o.email_hash = email_hash(c.email_normalized))$c$
    end,
    greatest(coalesce(p_interval_days, 30), 0))
$$;

create or replace function dm_preview(p_filter jsonb, p_channel text default 'email') returns jsonb
language plpgsql stable security definer set search_path = public, extensions as $$
declare res jsonb; s jsonb := rule('dm_settings'); has_dest text;
begin
  if not is_manager() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  if p_channel not in ('email', 'sms') then raise exception 'VALIDATION_ERROR' using errcode = '22023'; end if;
  has_dest := case when p_channel = 'sms'
      then $c$exists(select 1 from contact_phones p where p.contact_id = c.id and p.is_valid and p.phone_e164 ~ '^\+81[789]0[0-9]{8}$')$c$
      else $c$coalesce(c.email_normalized like '%%_@_%%', false)$c$ end;
  execute format($q$
    select jsonb_build_object(
      'matched', count(*),
      'eligible', count(*) filter (where %s),
      'excludedConsent', count(*) filter (where c.consent_status <> 'granted'),
      'excludedSuppressed', count(*) filter (where c.consent_status = 'granted' and c.is_suppressed),
      'excludedNoEmail', count(*) filter (where c.consent_status = 'granted' and not c.is_suppressed and not (%s)),
      'excludedNoName', count(*) filter (where c.consent_status = 'granted' and not c.is_suppressed and (%s) and not dm_name_ok(c.last_name)))
    from contacts c where c.deleted_at is null and %s $q$,
    dm_eligible_sql((s->>'resend_interval_days')::int, p_channel), has_dest, has_dest, compile_filter(p_filter)) into res;
  return res || jsonb_build_object('excludedOther', (res->>'matched')::int - (res->>'eligible')::int
    - (res->>'excludedConsent')::int - (res->>'excludedSuppressed')::int - (res->>'excludedNoEmail')::int - (res->>'excludedNoName')::int);
end $$;
