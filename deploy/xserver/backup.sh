#!/usr/bin/env bash
# 毎晩のバックアップ（systemd の iegao-backup.timer から実行）。
#  1. データ（業務データ・ログインユーザー）を pg_dump で取り出す（復元は restore-data.sh）
#  2. 念のため DB 全体のダンプも取る（調査用）
#  3. サーバーの設定（鍵を含む .env 類）も一緒にまとめる
#  4. 合言葉（secrets/backup-passphrase）で暗号化して backups/ に保存。14 日より古いものは消す
#  5. 外部の保存先（rclone の iegao-offsite）が設定されていれば、そこにもコピーする
# 失敗したら社長にメールで知らせる。
set -euo pipefail
source "$(dirname "$0")/lib.sh"
trap 'notify "【CRM】バックアップに失敗しました" "$(hostname) で $(date "+%F %T") のバックアップが失敗しました。サーバーの状態を確認してください。"' ERR

PASS="$SECRETS_DIR/backup-passphrase"
[ -s "$PASS" ] || die "$PASS がありません（install.sh で作成されます）"
mkdir -p "$BACKUP_DIR"
stamp="$(date +%Y%m%d-%H%M%S)"
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT

log "データを取り出しています"
excl=(); for t in "${AUTH_EXCLUDE[@]}"; do excl+=(--exclude-table-data="$t"); done
schemas=(); for s in "${DATA_SCHEMAS[@]}"; do schemas+=(-n "$s"); done
docker exec "$DB_CONTAINER" pg_dump -U supabase_admin -d postgres -Fc --data-only "${schemas[@]}" "${excl[@]}" > "$work/data.dump"
docker exec "$DB_CONTAINER" pg_dump -U supabase_admin -d postgres -Fc > "$work/full.dump"
table_counts > "$work/counts.txt"
cp "$SUPABASE_DIR/.env" "$work/supabase.env"; cp "$IEGAO_DIR/app.env" "$work/app.env"
git -C "$IEGAO_DIR/repo" rev-parse HEAD > "$work/app-commit.txt" 2>/dev/null || true

out="$BACKUP_DIR/iegao-$stamp.tar.gpg"
tar -C "$work" -cf - . | gpg --batch --yes --pinentry-mode loopback --passphrase-file "$PASS" --symmetric --cipher-algo AES256 -o "$out"
chmod 600 "$out"
log "保存しました: $out ($(du -h "$out" | cut -f1))"

find "$BACKUP_DIR" -name 'iegao-*.tar.gpg' -mtime +14 -delete

if command -v rclone >/dev/null && rclone listremotes 2>/dev/null | grep -qx 'iegao-offsite:'; then
  log "外部の保存先にコピーしています"
  rclone copy "$out" iegao-offsite:iegao-backups/ --retries 3
  rclone delete iegao-offsite:iegao-backups/ --min-age 30d || true
fi
log "バックアップ完了"
