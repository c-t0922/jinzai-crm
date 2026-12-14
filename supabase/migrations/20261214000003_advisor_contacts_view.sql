-- P1-AUTH-07 最高顧問責任者（advisor）にお客様一覧・お客様の詳細を閲覧のみで見せる（2026-12-14 社長決定「お客様一覧も見せる」）
-- ・電話番号は伏せる：advisor だけのユーザーには contact_phones を返さない（RESTRICTIVE。画面だけでなく DB で止める）
-- ・変更系の RPC は can_view_contact()（advisor を含まない）や is_manager() で判定しているため、advisor は何も変更できない
-- ・アポ・架電結果・担当の履歴は、詳細画面の「対応履歴」に出すため閲覧のみ許可

create or replace function is_advisor_only() returns boolean
language sql stable security definer set search_path = public as $$
  select has_role('advisor')
     and not exists(select 1 from user_roles where user_id = app_user_id() and role in ('admin','pm','team_leader','caller','career_advisor'))
$$;
revoke execute on function is_advisor_only() from public, anon;
grant execute on function is_advisor_only() to authenticated;

create policy contacts_select_advisor on contacts for select to authenticated using ((select has_role('advisor')));
create policy call_results_select_advisor on call_results for select to authenticated using ((select has_role('advisor')));
create policy appointments_select_advisor on appointments for select to authenticated using ((select has_role('advisor')));
create policy assignments_select_advisor on assignments for select to authenticated using ((select has_role('advisor')));

-- 電話番号そのものは見せない（検索の「電話番号で探す」も advisor には効かない）
create policy contact_phones_hide_advisor on contact_phones as restrictive for select to authenticated
  using (not (select is_advisor_only()));
