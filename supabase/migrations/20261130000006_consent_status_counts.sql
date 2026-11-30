-- =====================================================================
-- 利用許諾の状況別件数（管理者用）。24 万件規模で状況ごとに count を 5 回走らせるとタイムアウトするため、
-- 1 回の集計で返す。件数のみで個人情報は返さない。
-- =====================================================================
create or replace function consent_status_counts() returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'FORBIDDEN' using errcode = '42501'; end if;
  return coalesce((select jsonb_object_agg(s, n) from (
    select consent_status::text s, count(*) n from contacts where deleted_at is null group by 1) t), '{}'::jsonb);
end $$;
revoke all on function consent_status_counts() from public, anon;
grant execute on function consent_status_counts() to authenticated;
