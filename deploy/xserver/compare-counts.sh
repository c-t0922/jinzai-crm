#!/usr/bin/env bash
# 引っ越し後の件数照合：クラウドで数えた counts.txt と、このサーバーの今の件数を比べる。1 件でも違えば失敗にする。
# 使い方：compare-counts.sh backups/cloud-…/counts.txt
set -euo pipefail
source "$(dirname "$0")/lib.sh"
want="${1:?counts.txt を指定してください}"
have="$(mktemp)"; trap 'rm -f "$have"' EXIT
table_counts | grep -v '^auth.mfa_factors ' > "$have"
if diff -u "$want" "$have"; then
  log "全 $(wc -l < "$want") テーブルの件数が一致しました"
else
  die "件数が一致しないテーブルがあります（上の差分）"
fi
