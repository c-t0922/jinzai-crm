#!/usr/bin/env bash
# Supabase クラウド（今の本番 DB）からデータを取り出す（引っ越し用。クラウド側は読むだけで何も変えない）。
# 使い方：CLOUD_DB_URL='postgresql://postgres.<ref>:<DBパスワード>@aws-0-ap-northeast-1.pooler.supabase.com:5432/postgres' dump-cloud.sh
#   接続文字列は Supabase の「Connect」→「Session pooler」のもの（IPv4 で届く）。パスワードはこの画面だけで扱い、保存しない。
# 出力：backups/cloud-YYYYMMDD-HHMMSS/data.dump と counts.txt（クラウド側の全テーブル件数）
# その後：restore-data.sh backups/cloud-…/data.dump → 件数照合（compare-counts.sh）
set -euo pipefail
source "$(dirname "$0")/lib.sh"
: "${CLOUD_DB_URL:?CLOUD_DB_URL を指定してください}"
out="$BACKUP_DIR/cloud-$(date +%Y%m%d-%H%M%S)"; mkdir -p "$out"; chmod 700 "$out"

# 多要素認証の登録（mfa_factors）はクラウド側で暗号化されている場合があるため移さない（社長は初回ログイン時に登録し直す）
excl=(); for t in "${AUTH_EXCLUDE[@]}" auth.mfa_factors; do excl+=(--exclude-table-data="$t"); done
schemas=(); for s in "${DATA_SCHEMAS[@]}"; do schemas+=(-n "$s"); done

log "クラウドの件数を数えています"
table_counts "$CLOUD_DB_URL" | grep -v '^auth.mfa_factors ' > "$out/counts.txt"
log "クラウドからデータを取り出しています（数分かかります）"
docker exec -e PGCONNECT_TIMEOUT=20 "$DB_CONTAINER" pg_dump "$CLOUD_DB_URL" -Fc --data-only "${schemas[@]}" "${excl[@]}" > "$out/data.dump"
chmod 600 "$out/data.dump" "$out/counts.txt"
log "完了: $out（$(du -h "$out/data.dump" | cut -f1)）"
echo "$out"
