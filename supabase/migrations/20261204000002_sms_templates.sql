-- =====================================================================
-- P2-DM-19 SMS の定型文（2026-12-04 社長指示「定型文を入れれるように設定して」）
--  * DM 配信の作成画面と「SMS のやり取り」の返信欄で、登録した文面を選んで入れられるようにする。
--  * 追加・編集・削除は管理者・PM（DM 配信を作る人）だけ。読むのはログインしている全員（返信欄で使うため）。
--  * {姓} は送るときに相手の姓に置き換わる（DM と同じ）。
--  * 最初の定型文として、12/04 の AB テスト用の A・B 文面を入れる（LP①・LP② 用）。
-- =====================================================================
create table sms_templates (
  id uuid primary key default gen_random_uuid(),
  label text not null check (char_length(btrim(label)) between 1 and 40),
  body text not null check (char_length(btrim(body)) between 1 and 300),
  sort_order integer not null default 0,
  created_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table sms_templates is 'SMS の定型文（DM 配信の作成・個別のやり取りで選んで入れる）。P2-DM-19';
create index sms_templates_order_idx on sms_templates (sort_order, created_at);
create trigger sms_templates_updated_at before update on sms_templates for each row execute function set_updated_at();

alter table sms_templates enable row level security;
create policy sms_templates_select on sms_templates for select to authenticated using (true);
create policy sms_templates_manage on sms_templates for all to authenticated using ((select is_manager())) with check ((select is_manager()));
grant select, insert, update, delete on sms_templates to authenticated;

insert into sms_templates (label, body, sort_order) values
  ('A（LP①）年収はまだ上がる', '{姓}様、年収はまだ上がるかもしれません。', 10),
  ('B（LP②）好きで続けていますか', '{姓}様、今の仕事、好きで続けていますか？', 20);
