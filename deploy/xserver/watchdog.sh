#!/usr/bin/env bash
# 5 分ごとの見張り。異常が続いたら社長にメール（同じ内容は 6 時間に 1 回まで）。
#  - 画面と DB が応答するか（/api/health）。止まっていたら 1 回だけ自動で再起動を試す
#  - ディスクの空き（使用率 85% 超）
#  - 昨夜のバックアップがあるか（30 時間以内）
set -uo pipefail
source "$(dirname "$0")/lib.sh"
state="$IEGAO_DIR/.watchdog"; mkdir -p "$state"
domain="$(grep -E '^SITE_DOMAIN=' "$SUPABASE_DIR/.env" | cut -d= -f2-)"

alert() { # alert <種類> <件名> <本文>
  local f="$state/$1"
  if [ -f "$f" ] && [ $(( $(date +%s) - $(stat -c %Y "$f") )) -lt 21600 ]; then return; fi
  touch "$f"; notify "$2" "$3"
}
ok() { rm -f "$state/$1"; }

if curl -fsS --max-time 10 --resolve "$domain:443:127.0.0.1" "https://$domain/api/health" >/dev/null; then
  ok health; rm -f "$state/health-fail"
else
  n=$(( $(cat "$state/health-fail" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$state/health-fail"
  if [ "$n" -eq 2 ]; then (cd "$SUPABASE_DIR" && docker compose up -d >/dev/null 2>&1); fi
  if [ "$n" -ge 3 ]; then alert health "【CRM】画面が応答しません" "$(date '+%F %T') 時点で https://$domain が 15 分以上応答していません（自動の再起動でも直りませんでした）。"; fi
fi

use=$(df --output=pcent / | tail -1 | tr -dc 0-9)
if [ "$use" -gt 85 ]; then alert disk "【CRM】サーバーのディスクが残りわずかです" "ディスク使用率が ${use}% です。"; else ok disk; fi

latest=$(find "$BACKUP_DIR" -name 'iegao-*.tar.gpg' -mmin -1800 | head -1)
if [ -z "$latest" ]; then alert backup "【CRM】昨夜のバックアップがありません" "30 時間以内のバックアップが見つかりません。"; else ok backup; fi
