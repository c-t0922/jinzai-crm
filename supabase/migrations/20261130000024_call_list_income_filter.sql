-- =====================================================================
-- 年収ボタンで絞り込む（P2-CL-05、2026-11-30 社長「いつでも年収で絞り込めるように」）
--  * 年収は本人申告の帯のみ（docs/13 E12）。金額は持たない。帯が無い人は unknown（不明）。
--  * cl_members：p_income（帯の配列、null=すべて）で絞り込み。帯ごとの人数（incomeCounts、リスト全体）も返す。
--  * cl_segment_lists：p_income を指定すると、各リストの人数をその帯の人だけで数える。
-- =====================================================================

drop function if exists cl_members(uuid, jsonb, int);
drop function if exists cl_segment_lists(text);

create or replace function cl_members(p_list uuid, p_after jsonb default null, p_limit int default 50, p_income text[] default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare lim int := least(greatest(coalesce(p_limit, 50), 1), 200); res jsonb; counts jsonb;
  a1 int := (p_after->>'b')::int; a2 double precision := (p_after->>'t')::double precision; a3 uuid := (p_after->>'id')::uuid;
begin
  perform require_list_manager();
  select coalesce(jsonb_object_agg(b, n), '{}') into counts from (
    select coalesce(c.income_band, 'unknown') b, count(*) n
    from call_list_members m join contacts c on c.id = m.contact_id
    where m.call_list_id = p_list and m.removed_at is null and c.deleted_at is null
    group by 1) t;
  with base as (
    select c.id, c.full_name, coalesce(c.last_name_kana, '') || coalesce(c.first_name_kana, '') kana,
           c.area_city, c.birth_year, c.employment_type, c.income_band, c.queue_state::text queue_state, c.call_count,
           c.last_called_at, c.last_call_result, c.callable, c.first_inquiry_at,
           contact_name_bad(c.full_name) name_bad,
           (case when contact_name_bad(c.full_name) then 1 else 0 end) k1,
           -extract(epoch from coalesce(c.first_inquiry_at, timestamptz '1970-01-01')) k2
    from call_list_members m
    join contacts c on c.id = m.contact_id
    where m.call_list_id = p_list and m.removed_at is null and c.deleted_at is null
      and (p_income is null or coalesce(c.income_band, 'unknown') = any(p_income))
  ), page as (
    select b.*, (select u.name from assignments a join users u on u.id = a.user_id where a.contact_id = b.id and a.released_at is null limit 1) assignee
    from base b
    where p_after is null or (b.k1, b.k2, b.id) > (a1, a2, a3)
    order by b.k1, b.k2, b.id
    limit lim + 1
  )
  select jsonb_build_object(
    'rows', coalesce((select jsonb_agg(to_jsonb(p) order by p.k1, p.k2, p.id) from (select * from page order by k1, k2, id limit lim) p), '[]'),
    'hasMore', (select count(*) from page) > lim,
    'incomeCounts', counts)
  into res;
  return res;
end $$;

revoke all on function cl_members(uuid, jsonb, int, text[]) from public, anon;
grant execute on function cl_members(uuid, jsonb, int, text[]) to authenticated;

create or replace function cl_segment_lists(p_pref text, p_income text[] default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare res jsonb; prefix text;
begin
  perform require_list_manager();
  prefix := (case when p_pref = '不明' then '都道府県不明' else p_pref end) || '｜';
  select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'status', l.status,
           'members', case when p_income is null then l.member_count else (
              select count(*) from call_list_members m join contacts c on c.id = m.contact_id
              where m.call_list_id = l.id and m.removed_at is null and c.deleted_at is null
                and coalesce(c.income_band, 'unknown') = any(p_income)) end,
           'assigned', (select count(*) from assignments a where a.call_list_id = l.id and a.released_at is null))), '[]')
    into res
  from call_lists l
  where l.status <> 'archived' and left(l.name, length(prefix)) = prefix;
  return res;
end $$;

revoke all on function cl_segment_lists(text, text[]) from public, anon;
grant execute on function cl_segment_lists(text, text[]) to authenticated;
