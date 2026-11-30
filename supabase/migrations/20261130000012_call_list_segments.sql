-- =====================================================================
-- 架電リストの区分表（P2-CL-01、2026-11-30 社長指示）
--  「47 都道府県 → 雇用形態 → 年齢」で架電リストを分けるため、作成前に区分ごとの人数を返す。
--  * 人数だけを返し、氏名・連絡先は返さない。閲覧は架電リスト管理者（require_list_manager）。
--  * 対象はリストに入れられる人（cl_refresh と同じ：架電可・未対応/再架電・他担当が対応中でない）。
--  * 区分の切り方は画面側（src/lib/call-list-segments.ts）と同じにする。
--      雇用形態：F 正社員 / S 自営業 / P パート・アルバイト / D 派遣・契約 / O 主婦・その他・不明
--      年齢    ：2 〜29歳 / 3 30代 / 4 40代 / 5 50歳〜 / X 不明
-- =====================================================================

create or replace function cl_segment_counts(p_pref text default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare res jsonb;
begin
  perform require_list_manager();
  if p_pref is null then
    -- 都道府県ごとの人数（都道府県の選択用）
    select coalesce(jsonb_agg(jsonb_build_object('pref', pref, 'n', n) order by n desc), '[]') into res
    from (
      select coalesce(c.area_pref, '不明') pref, count(*)::int n
      from contacts c
      where c.deleted_at is null and c.callable and c.queue_state in ('new', 'recall')
        and not exists(select 1 from assignments a where a.contact_id = c.id and a.released_at is null)
      group by 1
    ) t;
  else
    -- 指定した都道府県の 雇用形態 × 年齢
    select coalesce(jsonb_agg(jsonb_build_object('emp', emp, 'age', age, 'n', n, 'inList', in_list)), '[]') into res
    from (
      select
        case when c.employment_type = 'full_time' then 'F'
             when c.employment_type = 'self_employed' then 'S'
             when c.employment_type = 'part_time' then 'P'
             when c.employment_type in ('dispatch', 'contract') then 'D'
             else 'O' end emp,
        case when c.birth_year is null then 'X'
             when extract(year from current_date)::int - c.birth_year < 30 then '2'
             when extract(year from current_date)::int - c.birth_year < 40 then '3'
             when extract(year from current_date)::int - c.birth_year < 50 then '4'
             else '5' end age,
        count(*)::int n,
        count(*) filter (where exists(
          select 1 from call_list_members m join call_lists l on l.id = m.call_list_id
          where m.contact_id = c.id and m.removed_at is null and l.status <> 'archived'))::int in_list
      from contacts c
      where c.deleted_at is null and c.callable and c.queue_state in ('new', 'recall')
        and (case when p_pref = '不明' then c.area_pref is null else c.area_pref = p_pref end)
        and not exists(select 1 from assignments a where a.contact_id = c.id and a.released_at is null)
      group by 1, 2
    ) t;
  end if;
  return res;
end $$;

revoke all on function cl_segment_counts(text) from public, anon;
grant execute on function cl_segment_counts(text) to authenticated;
