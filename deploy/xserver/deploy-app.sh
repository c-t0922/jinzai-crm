#!/usr/bin/env bash
# 最新の main を本番に反映する（root で実行）。
#  1. GitHub から main を取得  2. アプリのイメージを作る（この間も今の画面は動いたまま）
#  3. DB のマイグレーションを適用  4. 新しいアプリに入れ替え（数秒）  5. 応答を確認、だめなら前の版に戻す
# 使い方：deploy-app.sh            … main の最新を反映
#         deploy-app.sh --first    … 初回（02-install.sh から呼ぶ）
#         deploy-app.sh --if-changed … main が変わっていたときだけ反映（iegao-deploy.timer が 5 分ごとに実行）
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
# 実行中に git がこのファイル自体を書き換えても壊れないよう、一時コピーから実行し直す
if [ -z "${IEGAO_DEPLOY_COPY:-}" ]; then
  tmp="$(mktemp)"; cp "$0" "$tmp"
  IEGAO_DEPLOY_COPY=1 IEGAO_HERE="$HERE" exec bash "$tmp" "$@"
fi
HERE="${IEGAO_HERE:-$HERE}"
# shellcheck source=lib.sh
source "$HERE/lib.sh"
REPO="$IEGAO_DIR/repo"
exec 9>"$IEGAO_DIR/.deploy.lock"; flock -n 9 || { log "別の反映が実行中のため終了します"; exit 0; }
cd "$SUPABASE_DIR"

if [ "${1:-}" != "--first" ]; then
  git -C "$REPO" fetch --quiet origin main
  if [ "${1:-}" = "--if-changed" ] && [ "$(git -C "$REPO" rev-parse HEAD)" = "$(git -C "$REPO" rev-parse origin/main)" ]; then exit 0; fi
  git -C "$REPO" reset --quiet --hard origin/main
  # 設定ファイルの更新を反映（鍵の入った .env・app.env は触らない）
  cp "$REPO/deploy/xserver/docker-compose.iegao.yml" "$SUPABASE_DIR/"
  cp "$REPO/deploy/xserver/Caddyfile" "$IEGAO_DIR/Caddyfile"
fi
commit="$(git -C "$REPO" rev-parse --short HEAD)"

log "アプリのイメージを作っています（$commit）"
# DOCKER_BUILD_EXTRA は試験環境用（プロキシ越しのビルド）。本番では空
# shellcheck disable=SC2086
docker build -q ${DOCKER_BUILD_EXTRA:-} -f "$REPO/deploy/xserver/Dockerfile" -t "iegao-crm:$commit" "$REPO" >/dev/null
prev="$(docker image inspect -f '{{.Id}}' iegao-crm:current 2>/dev/null || true)"

log "データベースを起動・マイグレーションを適用"
docker compose up -d db >/dev/null 2>&1
for _ in $(seq 60); do docker exec "$DB_CONTAINER" pg_isready -U postgres -q && break; sleep 2; done
docker compose up -d auth rest meta api-gw studio >/dev/null 2>&1
"$HERE/apply-migrations.sh" "$REPO"

log "アプリを入れ替えます"
docker tag "iegao-crm:$commit" iegao-crm:current
docker compose up -d >/dev/null 2>&1
docker compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile >/dev/null 2>&1 || true

for _ in $(seq 30); do
  if [ "$(docker inspect -f '{{.State.Health.Status}}' iegao-app 2>/dev/null)" = healthy ]; then
    log "反映しました（$commit）"
    docker image prune -f >/dev/null 2>&1 || true
    exit 0
  fi
  sleep 3
done

if [ -n "$prev" ]; then
  log "新しい版が応答しないため、前の版に戻します"
  docker tag "$prev" iegao-crm:current
  docker compose up -d app >/dev/null 2>&1
fi
notify "【CRM】本番への反映に失敗しました" "$commit の反映に失敗したため、前の版で動かしています。"
die "反映に失敗しました（$commit）。DB のマイグレーションは適用済みです"
