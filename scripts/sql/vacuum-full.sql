-- =====================================================================
-- 削除・更新で残った空き領域をディスクに返す（データは変わらない）
--  Supabase の SQL エディタで「1 行ずつ」実行する（まとめて実行すると
--  "VACUUM cannot run inside a transaction block" になる）。
--  実行中はその表が数秒〜1 分ほどロックされる（架電画面が一瞬待たされる）。
-- =====================================================================

-- 1) 実行前の容量（読み取りのみ）
select c.relname as table_name,
       pg_size_pretty(pg_total_relation_size(c.oid)) as total,
       pg_size_pretty(pg_relation_size(c.oid)) as rows_only,
       s.n_live_tup as live_rows, s.n_dead_tup as dead_rows
from pg_class c join pg_stat_user_tables s on s.relid = c.oid
order by pg_total_relation_size(c.oid) desc limit 15;
select pg_size_pretty(pg_database_size(current_database())) as database_size;

-- 2) 詰め直し（1 行ずつ実行）
vacuum (full, analyze) contacts;
vacuum (full, analyze) consents;
vacuum (full, analyze) contact_phones;
vacuum (full, analyze) contact_sources;

-- 3) 実行後の容量：1) をもう一度実行する
