-- =====================================================================
-- データベースを無料枠（500MB）に収める（2026-11-30、本番 540MB で超過）
--  * 顧客・電話番号・利用許諾・架電履歴のデータは 1 件も削除・変更しない。
--  * 重複候補（duplicate_candidates）：20261130000002 で不要な候補を削除したが、
--    PostgreSQL は削除しただけではディスクを返さない（115MB のまま）。
--    残っている候補を一時表に退避 → TRUNCATE（ディスクを即時返却）→ 書き戻す、で詰め直す。
--    候補の中身（確認済み・未確認とも）はそのまま残る。
--  * 使われていない索引を削除する（必要になれば create index で作り直せる）。
--     - contact_phones(phone_e164)：電話番号検索は「部分一致（like '%…%'）」で、
--       この B-tree 索引は使われない。重複確認は contact_id 索引で足りる。
--     - contacts(primary_source)：値が 3 種類（kintone / lp / manual）しかなく、索引が選ばれない。
--  * 残りの「削除済み行の空き領域」（contacts・consents など）は VACUUM FULL で返す必要がある。
--    VACUUM はマイグレーション（トランザクション内）では実行できないため、
--    scripts/sql/vacuum-full.sql を Supabase の SQL エディタで 1 文ずつ実行する。
-- =====================================================================

-- 重複候補の詰め直し
create temp table _dup_keep on commit drop as select * from duplicate_candidates;
truncate duplicate_candidates;
insert into duplicate_candidates select * from _dup_keep;

-- 使われていない索引
drop index if exists contact_phones_phone_e164_idx;
drop index if exists contacts_source_idx;

analyze duplicate_candidates;
analyze contact_phones;
analyze contacts;
