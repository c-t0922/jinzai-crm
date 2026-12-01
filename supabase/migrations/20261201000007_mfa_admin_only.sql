-- =====================================================================
-- 二段階認証（MFA）の必須はシステム管理者だけにする（2026-12-01 社長判断 P1-AUTH-03）
--  * これまで：管理者・PM は aal2（MFA 済み）のセッションでないと管理権限を持たない
--  * これから：管理者だけ aal2 が必要。PM は MFA なしでも PM の権限を持つ
-- =====================================================================
update call_rules set description = 'システム管理者の多要素認証必須（ローカル開発のみ false 可）' where key = 'mfa_required';

create or replace function is_manager() returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from user_roles where user_id = app_user_id() and role = 'pm')
      or (mfa_ok() and exists(select 1 from user_roles where user_id = app_user_id() and role = 'admin'))
$$;

create or replace function has_role(r app_role) returns boolean
language sql stable security definer set search_path = public as $$
  select exists(select 1 from user_roles where user_id = app_user_id() and role = r)
     and (r <> 'admin' or mfa_ok())
$$;
