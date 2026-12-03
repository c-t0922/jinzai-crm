#!/usr/bin/env bash
# CRM 一式（Supabase＋CRM・LP＋HTTPS の入口）を入れる。root で 1 回実行（01-harden.sh の後）。
# 使い方：DOMAIN=crm.example.jp bash 02-install.sh
#   事前に：リポジトリを /opt/iegao/repo に clone 済みであること（README の手順）
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "root で実行してください"; exit 1; }
: "${DOMAIN:?DOMAIN=crm.example.jp のように指定してください}"
SUPABASE_REF="${SUPABASE_REF:-self-hosted/v0.8.6}"   # 公式のセルフホスト版（確認済みの版に固定）
HERE="$(cd "$(dirname "$0")" && pwd)"
source "$HERE/lib.sh"
REPO="$IEGAO_DIR/repo"
[ -d "$REPO/.git" ] || die "$REPO にリポジトリがありません"

echo "== Docker"
if ! command -v docker >/dev/null; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" > /etc/apt/sources.list.d/docker.list
  apt-get update -q && apt-get -y -q install docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
# コンテナのログが溜まりすぎないようにする
if [ ! -f /etc/docker/daemon.json ]; then
  echo '{"log-driver":"json-file","log-opts":{"max-size":"20m","max-file":"5"}}' > /etc/docker/daemon.json
  systemctl restart docker
fi
systemctl enable --now docker

echo "== Supabase（公式 $SUPABASE_REF）"
mkdir -p "$IEGAO_DIR" "$BACKUP_DIR" "$SECRETS_DIR"; chmod 700 "$SECRETS_DIR" "$BACKUP_DIR"
if [ ! -d "$SUPABASE_DIR" ]; then
  tmp="$(mktemp -d)"
  git clone --quiet --filter=blob:none --no-checkout --depth=1 --branch "$SUPABASE_REF" https://github.com/supabase/supabase "$tmp/sb"
  git -C "$tmp/sb" sparse-checkout set docker && git -C "$tmp/sb" checkout --quiet
  cp -r "$tmp/sb/docker" "$SUPABASE_DIR"; echo "$SUPABASE_REF" > "$SUPABASE_DIR/.supabase-version"; rm -rf "$tmp"
fi
cp "$HERE/docker-compose.iegao.yml" "$SUPABASE_DIR/"
cp "$HERE/Caddyfile" "$IEGAO_DIR/Caddyfile"
if [ ! -f "$SUPABASE_DIR/.env" ]; then
  docker run --rm -v "$HERE:/w:ro" -v "$SUPABASE_DIR:/s" node:22-bookworm-slim node /w/gen-env.mjs /s "$DOMAIN"
fi
chmod 600 "$SUPABASE_DIR/.env"

echo "== バックアップの合言葉"
if [ ! -s "$SECRETS_DIR/backup-passphrase" ]; then
  openssl rand -base64 32 > "$SECRETS_DIR/backup-passphrase"; chmod 600 "$SECRETS_DIR/backup-passphrase"
  echo "!! $SECRETS_DIR/backup-passphrase を作りました。中身を紙などに控えて社長が保管してください（サーバーが壊れたとき、外部のバックアップを開くのに必要）"
fi

echo "== アプリの設定（app.env）"
if [ ! -f "$IEGAO_DIR/app.env" ]; then
  env_get() { grep -E "^$1=" "$SUPABASE_DIR/.env" | cut -d= -f2-; }
  sed -e "s#^SUPABASE_URL=.*#SUPABASE_URL=https://$DOMAIN#" \
      -e "s#^SUPABASE_ANON_KEY=.*#SUPABASE_ANON_KEY=$(env_get ANON_KEY)#" \
      -e "s#^SUPABASE_SERVICE_ROLE_KEY=.*#SUPABASE_SERVICE_ROLE_KEY=$(env_get SERVICE_ROLE_KEY)#" \
      "$HERE/app.env.example" > "$IEGAO_DIR/app.env"
  chmod 600 "$IEGAO_DIR/app.env"
  echo "!! $IEGAO_DIR/app.env の空欄（Brevo・SMS・kintone・カレンダーの鍵）は社長が貼り付けます"
fi

echo "== 起動"
"$HERE/deploy-app.sh" --first

echo "== 自動実行（毎晩のバックアップ・5 分ごとの見張り・main の自動反映）"
install -m 644 "$HERE/systemd/"*.service "$HERE/systemd/"*.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now iegao-backup.timer iegao-watchdog.timer iegao-deploy.timer
echo "== 最初のバックアップ"
"$HERE/backup.sh"
echo "== 完了：https://$DOMAIN"
