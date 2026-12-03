#!/usr/bin/env bash
# supabase/migrations/*.sql のうち、まだ適用していないものを古い順に1つずつ適用する。
# 適用済みの記録は Supabase CLI と同じ supabase_migrations.schema_migrations に残す（クラウドから移した記録もそのまま使える）。
# 1 ファイルずつ 1 トランザクション。失敗したらそこで止まり、以降は適用しない。
# 使い方：apply-migrations.sh <リポジトリのディレクトリ>
set -euo pipefail
REPO="${1:?リポジトリのディレクトリを指定してください}"
DB_CONTAINER="${DB_CONTAINER:-supabase-db}"
psql_db() { docker exec -i -e PGOPTIONS="-c client_min_messages=warning" "$DB_CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q "$@"; }

psql_db <<'SQL'
create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (version text primary key, statements text[], name text);
SQL

applied="$(psql_db -At -c "select version from supabase_migrations.schema_migrations")"
count=0
for f in "$REPO"/supabase/migrations/*.sql; do
  base="$(basename "$f" .sql)"
  version="${base%%_*}"
  name="${base#*_}"
  if grep -qx "$version" <<<"$applied"; then continue; fi
  echo "適用: $base"
  { echo "begin;"; cat "$f"; echo ";"; echo "insert into supabase_migrations.schema_migrations(version, name) values ('$version', '$name');"; echo "commit;"; } | psql_db
  count=$((count + 1))
done
echo "マイグレーション：新しく ${count} 件を適用しました。"
