-- =====================================================================
-- 雇用形態・借入額を追加（2026-11-30、社長指示）
--  * kintone LP問合せの「雇用形態」（本人申告）を区分に変換して保存し、条件ビルダーで絞り込めるようにする。
--  * 「借入額」（自社 LP での本人申告）は社長判断でランク付け・リスト管理にのみ使う（docs/13 E13）。
--    金額は持たず帯だけ保存する。信用情報機関（CIC/JICC）の情報・事前審査の結果は引き続き取り込まない。
-- =====================================================================

alter table contacts
  add column employment_type text check (employment_type in ('full_time', 'contract', 'dispatch', 'part_time', 'self_employed',
                                                             'executive', 'civil_servant', 'homemaker', 'student', 'unemployed', 'other'));
comment on column contacts.employment_type is '雇用形態（問合せ時の本人申告）';
create index contacts_employment_idx on contacts(employment_type);
alter table contacts
  add column debt_band text check (debt_band in ('none', 'u100', '100', '200', '300', '400', '500plus'));
comment on column contacts.debt_band is '借入額の帯（万円、問合せ時の本人申告）。金額は保存しない。ランク付け・リスト管理用（docs/13 E13）';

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

create or replace function import_contacts(p_job uuid, p_rows jsonb, p_errors jsonb default '[]')
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  j sync_jobs;
  v_ins int; v_upd int; v_grant int; v_deny int; v_dup int; v_err int;
begin
  if not is_admin() then raise exception 'FORBIDDEN'; end if;
  select * into j from sync_jobs where id = p_job for update;
  if j.id is null or j.source not in ('csv', 'kintone_api') then raise exception 'NOT_FOUND'; end if;
  if j.status <> 'running' then raise exception 'JOB_CLOSED'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 2000 then raise exception 'VALIDATION'; end if;

  drop table if exists _imp, _ph;
  create temp table _imp on commit drop as
  select distinct on (r."recordId")
    left(trim(r."recordId"), 64) as record_id,
    left(trim(r."lastName"), 50) as last_name,
    left(coalesce(trim(r."firstName"), ''), 50) as first_name,
    left(nullif(trim(r."lastKana"), ''), 50) as last_kana,
    left(nullif(trim(r."firstKana"), ''), 50) as first_kana,
    coalesce(r.phones, '[]'::jsonb) as phones,
    lower(nullif(trim(r.email), '')) as email,
    left(nullif(trim(r.pref), ''), 10) as pref,
    left(nullif(trim(r.city), ''), 100) as city,
    r."inquiredAt" as inquired_at,
    left(nullif(trim(r."sourceDetail"), ''), 100) as source_detail,
    case when r.consent in ('granted', 'denied') then r.consent end as consent,
    case when r.gender in ('male', 'female', 'other') then r.gender end as gender,
    case when r."birthDate" between date '1900-01-01' and current_date then r."birthDate" end as birth_date,
    case when r."birthYear" between 1900 and extract(year from current_date)::int then r."birthYear" end as birth_year,
    case when r."incomeBand" in ('u100', '100', '200', '300', '400', '500plus') then r."incomeBand" end as income_band,
    case when r.employment in ('full_time', 'contract', 'dispatch', 'part_time', 'self_employed', 'executive', 'civil_servant',
                               'homemaker', 'student', 'unemployed', 'other') then r.employment end as employment_type,
    case when r."debtBand" in ('none', 'u100', '100', '200', '300', '400', '500plus') then r."debtBand" end as debt_band,
    null::uuid as contact_id,
    false as is_new
  from jsonb_to_recordset(p_rows) as r("recordId" text, "lastName" text, "firstName" text, "lastKana" text, "firstKana" text,
       phones jsonb, email text, pref text, city text, "inquiredAt" timestamptz, "sourceDetail" text, consent text,
       gender text, "birthDate" date, "birthYear" int, "incomeBand" text, employment text, "debtBand" text)
  where coalesce(trim(r."recordId"), '') <> '' and coalesce(trim(r."lastName"), '') <> ''
  order by r."recordId";

  -- 既存（同じ kintone アプリ・レコード番号）を特定
  update _imp i set contact_id = s.contact_id
  from contact_sources s
  where s.source_system = 'kintone' and s.source_app_id = j.source_app_id and s.source_record_id = i.record_id;
  update _imp set contact_id = gen_random_uuid(), is_new = true where contact_id is null;

  -- 新規：利用許諾は未確認（架電不可）で登録
  insert into contacts(id, last_name, first_name, last_name_kana, first_name_kana, email, area_pref, area_city,
                       first_inquiry_at, primary_source, source_detail, gender, birth_date, birth_year, income_band, employment_type, debt_band)
  select contact_id, last_name, first_name, last_kana, first_kana, email, pref, city, inquired_at, 'kintone', source_detail,
         gender, birth_date, coalesce(extract(year from birth_date)::int, birth_year), income_band, employment_type, debt_band
  from _imp where is_new;
  get diagnostics v_ins = row_count;
  insert into contact_sources(contact_id, source_system, source_app_id, source_record_id)
  select contact_id, 'kintone', j.source_app_id, record_id from _imp where is_new;

  -- 既存：属性のみ更新（許諾・キュー・担当・削除状態は変えない）
  update contacts c set last_name = i.last_name, first_name = i.first_name,
    last_name_kana = coalesce(i.last_kana, c.last_name_kana), first_name_kana = coalesce(i.first_kana, c.first_name_kana),
    email = coalesce(i.email, c.email), area_pref = coalesce(i.pref, c.area_pref), area_city = coalesce(i.city, c.area_city),
    first_inquiry_at = coalesce(c.first_inquiry_at, i.inquired_at), source_detail = coalesce(i.source_detail, c.source_detail),
    gender = coalesce(i.gender, c.gender), birth_date = coalesce(i.birth_date, c.birth_date),
    birth_year = coalesce(extract(year from i.birth_date)::int, i.birth_year, c.birth_year),
    income_band = coalesce(i.income_band, c.income_band),
    employment_type = coalesce(i.employment_type, c.employment_type),
    debt_band = coalesce(i.debt_band, c.debt_band)
  from _imp i where c.id = i.contact_id and not i.is_new
    and (c.last_name, c.first_name, c.last_name_kana, c.first_name_kana, c.email, c.area_pref, c.area_city, c.source_detail,
         c.gender, c.birth_date, c.birth_year, c.income_band, c.employment_type, c.debt_band)
        is distinct from (i.last_name, i.first_name, coalesce(i.last_kana, c.last_name_kana), coalesce(i.first_kana, c.first_name_kana),
        coalesce(i.email, c.email), coalesce(i.pref, c.area_pref), coalesce(i.city, c.area_city), coalesce(i.source_detail, c.source_detail),
        coalesce(i.gender, c.gender), coalesce(i.birth_date, c.birth_date),
        coalesce(extract(year from i.birth_date)::int, i.birth_year, c.birth_year), coalesce(i.income_band, c.income_band), coalesce(i.employment_type, c.employment_type), coalesce(i.debt_band, c.debt_band));
  get diagnostics v_upd = row_count;

  -- 電話番号（未登録のものだけ追加。E.164 の形式を DB でも検証）
  create temp table _ph on commit drop as
  select i.contact_id, p.value #>> '{}' as e164, p.ordinality as ord
  from _imp i cross join lateral jsonb_array_elements(i.phones) with ordinality p
  where jsonb_typeof(p.value) = 'string' and (p.value #>> '{}') ~ '^\+81[1-9][0-9]{8,9}$' and p.ordinality <= 3;
  insert into contact_phones(contact_id, phone_e164, type, is_primary)
  select ph.contact_id, ph.e164,
         case when ph.e164 ~ '^\+81[789]0' then 'mobile' else 'landline' end,
         ph.ord = 1 and not exists(select 1 from contact_phones x where x.contact_id = ph.contact_id)
  from _ph ph
  where not exists(select 1 from contact_phones x where x.contact_id = ph.contact_id and x.phone_e164 = ph.e164);

  -- 重複候補（電話・メール一致。自動統合はしない）
  --  同じ番号・メールが 6 人以上にある場合は「共通の番号」（仮の番号・代表番号など）とみなし、候補にしない。
  --  （全組み合わせを作ると件数が人数の 2 乗で増え、無料枠の容量を圧迫するため。2026-11-30）
  with smallp as (
    select distinct h from (select phone_hash(ph.e164) h from _ph ph) t
    where (select count(*) from (select distinct x.contact_id from contact_phones x where x.phone_hash = t.h limit 6) s) <= 5
  ), smalle as (
    select distinct i.email e from _imp i
    where i.email is not null
      and (select count(*) from (select c.id from contacts c where c.email_normalized = i.email and c.deleted_at is null limit 6) s) <= 5
  ), pairs as (
    select least(ph.contact_id, x.contact_id) a, greatest(ph.contact_id, x.contact_id) b, 'phone' k
    from _ph ph join smallp sp on sp.h = phone_hash(ph.e164)
    join contact_phones x on x.phone_hash = sp.h and x.contact_id <> ph.contact_id
    union all
    select least(i.contact_id, c.id), greatest(i.contact_id, c.id), 'email'
    from _imp i join smalle se on se.e = i.email
    join contacts c on c.email_normalized = i.email and c.id <> i.contact_id and c.deleted_at is null
  ), agg as (select a, b, array_agg(distinct k) keys from pairs group by a, b)
  insert into duplicate_candidates(contact_id_a, contact_id_b, match_keys, score)
  select a, b, keys, cardinality(keys) * 0.5 from agg
  on conflict (contact_id_a, contact_id_b) do nothing;
  get diagnostics v_dup = row_count;

  -- 利用許諾：根拠が記録されている取り込みのみ。
  --  拒否は常に反映（安全側）。許諾は「未確認」の顧客にだけ反映し、拒否・撤回済みを復活させない。
  if j.consent_basis is not null then
    insert into consents(contact_id, status, basis, recorded_by, note)
    select i.contact_id, 'denied', j.consent_basis, app_user_id(), case j.source when 'csv' then 'CSV取り込み ' else 'kintone API取り込み ' end || p_job::text
    from _imp i join contacts c on c.id = i.contact_id
    where i.consent = 'denied' and c.consent_status not in ('denied', 'withdrawn');
    get diagnostics v_deny = row_count;
    insert into consents(contact_id, status, basis, recorded_by, note)
    select i.contact_id, 'granted', j.consent_basis, app_user_id(), case j.source when 'csv' then 'CSV取り込み ' else 'kintone API取り込み ' end || p_job::text
    from _imp i join contacts c on c.id = i.contact_id
    where i.consent = 'granted' and c.consent_status = 'unknown';
    get diagnostics v_grant = row_count;
  else
    v_deny := 0; v_grant := 0;
  end if;

  -- 変換エラー（レコード番号とコードのみ）
  insert into sync_errors(sync_job_id, source_record_id, error_code, message)
  select p_job, left(e->>'recordId', 64), left(coalesce(e->>'code', 'invalid'), 40), left(e->>'message', 100)
  from jsonb_array_elements(case when jsonb_typeof(p_errors) = 'array' then p_errors else '[]' end) e
  limit 2000;
  get diagnostics v_err = row_count;

  update sync_jobs set
    processed = coalesce(processed, 0) + jsonb_array_length(p_rows) + v_err,
    inserted = coalesce(inserted, 0) + v_ins,
    updated = coalesce(updated, 0) + v_upd,
    skipped = coalesce(skipped, 0) + (select count(*) from _imp where not is_new) - v_upd,
    error_count = coalesce(error_count, 0) + v_err,
    consent_granted = consent_granted + v_grant,
    consent_denied = consent_denied + v_deny,
    duplicate_candidates = sync_jobs.duplicate_candidates + v_dup
  where id = p_job;

  return jsonb_build_object('inserted', v_ins, 'updated', v_upd, 'granted', v_grant, 'denied', v_deny,
                            'duplicates', v_dup, 'errors', v_err);
end $$;
