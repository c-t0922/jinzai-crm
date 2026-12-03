-- P1-UX-06 アプリ名とサイドメニューの並びを画面から変えられるようにする（2026-12-03 社長指示）
--  * 「人材CRM」ではやる気が出ない → 名前を「スカウトスケバン」に変更（社長決定）（管理者設定でいつでも変更可）
--  * サイドメニューの並び（グループ名・順番）を管理者が変更し、全員に反映する
--  * どちらも call_rules（key/value）に保存。編集は既存の rules_admin ポリシー（システム管理者のみ）と監査トリガーで記録
insert into call_rules(key, value, description) values
  ('app_brand', '{"name":"スカウトスケバン","tagline":"いい人材、見逃さない。","mark":"ス"}'::jsonb, 'アプリの名前（管理者設定「アプリ名・メニューの並び」）'),
  ('nav_layout', '[]'::jsonb, 'サイドメニューの並び（空＝既定の並び）')
on conflict (key) do nothing;

-- ログイン画面・タブの題名に名前を出すため、app_brand の行だけは未ログインでも読める（他の設定は読めない）
grant select (key, value) on call_rules to anon;
create policy rules_select_brand on call_rules for select to anon using (key = 'app_brand');
