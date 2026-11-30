-- =====================================================================
-- リストのお客様一覧：並び順を「問い合わせが新しい順」に、名前不備は最後に（P2-CL-04、2026-11-30 社長指摘）
--  * LP の入力そのままのため「、、」「....」「A」等の名前がある。記号だけ・1 文字だけを「名前不備」とし最後に回す。
--  * キーセット：(名前不備, -問い合わせ日時の秒, id) の昇順。
-- =====================================================================

drop function if exists cl_members(uuid, text, uuid, int);

create or replace function contact_name_bad(n text) returns boolean
language sql immutable as $$
  select length(regexp_replace(coalesce(n, ''), '\s', '', 'g')) <= 1
      or coalesce(n, '') !~ '[ぁ-んァ-ヶｦ-ﾟ一-龯々a-zA-ZＡ-Ｚａ-ｚ]'
$$;

create or replace function cl_members(p_list uuid, p_after jsonb default null, p_limit int default 50)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare lim int := least(greatest(coalesce(p_limit, 50), 1), 200); res jsonb;
  a1 int := (p_after->>'b')::int; a2 double precision := (p_after->>'t')::double precision; a3 uuid := (p_after->>'id')::uuid;
begin
  perform require_list_manager();
  with base as (
    select c.id, c.full_name, coalesce(c.last_name_kana, '') || coalesce(c.first_name_kana, '') kana,
           c.area_city, c.birth_year, c.employment_type, c.queue_state::text queue_state, c.call_count,
           c.last_called_at, c.last_call_result, c.callable, c.first_inquiry_at,
           contact_name_bad(c.full_name) name_bad,
           (case when contact_name_bad(c.full_name) then 1 else 0 end) k1,
           -extract(epoch from coalesce(c.first_inquiry_at, timestamptz '1970-01-01')) k2
    from call_list_members m
    join contacts c on c.id = m.contact_id
    where m.call_list_id = p_list and m.removed_at is null and c.deleted_at is null
  ), page as (
    select b.*, (select u.name from assignments a join users u on u.id = a.user_id where a.contact_id = b.id and a.released_at is null limit 1) assignee
    from base b
    where p_after is null or (b.k1, b.k2, b.id) > (a1, a2, a3)
    order by b.k1, b.k2, b.id
    limit lim + 1
  )
  select jsonb_build_object(
    'rows', coalesce((select jsonb_agg(to_jsonb(p) order by p.k1, p.k2, p.id) from (select * from page order by k1, k2, id limit lim) p), '[]'),
    'hasMore', (select count(*) from page) > lim)
  into res;
  return res;
end $$;

revoke all on function cl_members(uuid, jsonb, int) from public, anon;
grant execute on function cl_members(uuid, jsonb, int) to authenticated;
