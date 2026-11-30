-- =====================================================================
-- 架電リストの中のお客様一覧（P2-CL-03、2026-11-30 社長「リストを開いても顧客名が出ない」）
--  * 架電リスト管理者だけが見られる（require_list_manager）。電話番号・メールは返さない（顧客詳細で確認）。
--  * 名前順のキーセット方式で 1 ページずつ返す（全件をまとめて返さない）。
-- =====================================================================

create or replace function cl_members(p_list uuid, p_after_name text default null, p_after_id uuid default null, p_limit int default 50)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare lim int := least(greatest(coalesce(p_limit, 50), 1), 200); res jsonb;
begin
  perform require_list_manager();
  with page as (
    select c.id, c.full_name, coalesce(c.last_name_kana, '') || coalesce(c.first_name_kana, '') kana,
           c.area_city, c.birth_year, c.employment_type, c.queue_state::text queue_state, c.call_count,
           c.last_called_at, c.last_call_result, c.callable,
           (select u.name from assignments a join users u on u.id = a.user_id where a.contact_id = c.id and a.released_at is null limit 1) assignee
    from call_list_members m
    join contacts c on c.id = m.contact_id
    where m.call_list_id = p_list and m.removed_at is null and c.deleted_at is null
      and (p_after_name is null or (c.full_name, c.id) > (p_after_name, p_after_id))
    order by c.full_name, c.id
    limit lim + 1
  )
  select jsonb_build_object(
    'rows', coalesce((select jsonb_agg(to_jsonb(p) order by p.full_name, p.id) from (select * from page order by full_name, id limit lim) p), '[]'),
    'hasMore', (select count(*) from page) > lim)
  into res;
  return res;
end $$;

revoke all on function cl_members(uuid, text, uuid, int) from public, anon;
grant execute on function cl_members(uuid, text, uuid, int) to authenticated;
