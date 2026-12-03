#!/usr/bin/env bash
# データを入れ直す（バックアップからの復元・Supabase クラウドからの引っ越しの両方で使う）。
# 使い方：
#   restore-data.sh backups/iegao-YYYYMMDD-HHMMSS.tar.gpg   … 暗号化バックアップから
#   restore-data.sh /path/to/data.dump                      … pg_dump（--data-only -Fc）から
# 手順：アプリを止める → 業務データ・ログインユーザーを空にする → 流し込む → 件数を表示 → アプリを起動
# ※ 今の DB の中身は消える。実行前に backup.sh を必ず取ること（このスクリプトも最初に自動で取る）。
set -euo pipefail
source "$(dirname "$0")/lib.sh"
src="${1:?復元するファイルを指定してください}"
[ -f "$src" ] || die "$src がありません"
[ "${YES:-}" = "1" ] || { read -r -p "今のデータを消して入れ直します。よろしいですか？ (yes と入力) " a; [ "$a" = "yes" ] || exit 1; }

work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
case "$src" in
  *.tar.gpg)
    gpg --batch --pinentry-mode loopback --passphrase-file "$SECRETS_DIR/backup-passphrase" -d "$src" | tar -C "$work" -xf -
    dump="$work/data.dump" ;;
  *) dump="$src" ;;
esac

if [ "${SKIP_PRE_BACKUP:-}" != "1" ]; then log "念のため今の状態をバックアップします"; "$(dirname "$0")/backup.sh"; fi

cd "$SUPABASE_DIR"
log "アプリを止めます（この間、画面は使えません）"
docker compose stop app auth rest >/dev/null 2>&1

log "業務データとログインユーザーを空にします"
psql_admin <<'SQL'
do $$
declare r record;
begin
  for r in select n.nspname, c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where c.relkind in ('r','p') and not c.relispartition and n.nspname in ('public','supabase_migrations')
  loop execute format('truncate table %I.%I cascade', r.nspname, r.relname); end loop;
end $$;
truncate auth.users cascade;
truncate auth.sso_providers cascade;
truncate auth.saml_relay_states cascade;
SQL

log "データを流し込みます"
docker exec -i "$DB_CONTAINER" pg_restore -U supabase_admin -d postgres --data-only --disable-triggers --single-transaction --no-owner < "$dump"

log "件数（復元後）"
table_counts | tee "$work/counts-after.txt"
if [ -f "$work/counts.txt" ]; then
  if diff -u "$work/counts.txt" "$work/counts-after.txt"; then log "件数はバックアップ時と完全に一致しました"; else die "件数が一致しません（上の差分を確認）"; fi
fi

log "アプリを起動します"
docker compose up -d >/dev/null 2>&1
log "復元完了"
