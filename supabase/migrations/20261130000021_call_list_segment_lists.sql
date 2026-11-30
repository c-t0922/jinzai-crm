-- =====================================================================
-- 架電リスト管理を区分表で見る（P2-CL-02、2026-11-30 社長指示「マスを押したらリストが出るように」）
--  * cl_segment_lists(pref)：その都道府県の区分リスト（名前が「都道府県｜」で始まる）と、件数・割当中の数。
--  * 人数・件数のみを返し、顧客の氏名・連絡先は返さない。架電リスト管理者のみ。
-- =====================================================================

create or replace function cl_segment_lists(p_pref text) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare res jsonb; prefix text;
begin
  perform require_list_manager();
  prefix := (case when p_pref = '不明' then '都道府県不明' else p_pref end) || '｜';
  select coalesce(jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'members', l.member_count, 'status', l.status,
           'assigned', (select count(*) from assignments a where a.call_list_id = l.id and a.released_at is null))), '[]')
    into res
  from call_lists l
  where l.status <> 'archived' and left(l.name, length(prefix)) = prefix;
  return res;
end $$;

revoke all on function cl_segment_lists(text) from public, anon;
grant execute on function cl_segment_lists(text) to authenticated;

-- 都道府県ごとの「作成済みリスト数・割当中」（都道府県の一覧に表示）
create or replace function cl_pref_list_summary() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare res jsonb;
begin
  perform require_list_manager();
  select coalesce(jsonb_agg(jsonb_build_object('pref', pref, 'lists', lists, 'assigned', assigned)), '[]') into res
  from (
    select case when split_part(l.name, '｜', 1) = '都道府県不明' then '不明' else split_part(l.name, '｜', 1) end pref,
           count(distinct l.id)::int lists,
           count(a.id)::int assigned
    from call_lists l
    left join assignments a on a.call_list_id = l.id and a.released_at is null
    where l.status <> 'archived' and l.name like '%｜%｜%'
    group by 1
  ) t;
  return res;
end $$;

revoke all on function cl_pref_list_summary() from public, anon;
grant execute on function cl_pref_list_summary() to authenticated;
