#!/usr/bin/env bash
# サーバーの安全設定（Ubuntu 24.04。root で 1 回実行。何度実行しても同じ状態になる）
#  - セキュリティ更新を毎日自動で入れる（必要なら深夜 4 時に自動再起動）
#  - 防火壁（ufw）：外から開けるのは SSH(22)・HTTP(80)・HTTPS(443) だけ
#  - SSH は鍵だけでログイン可（パスワードログイン禁止）。鍵が登録されていなければ禁止にせず止める（締め出し防止）
#  - 不正ログインの自動ブロック（fail2ban：10 分で 5 回失敗したら 1 時間締め出し）
#  - 時刻は日本時間、スワップ 4GB
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "root で実行してください"; exit 1; }
export DEBIAN_FRONTEND=noninteractive

echo "== パッケージ更新"
apt-get update -q
apt-get -y -q upgrade
apt-get -y -q install unattended-upgrades apt-listchanges ufw fail2ban gnupg ca-certificates curl git jq python3 rclone

echo "== 時刻"
timedatectl set-timezone Asia/Tokyo

echo "== セキュリティ更新の自動適用"
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'CONF'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT::Periodic::AutocleanInterval "7";
CONF
cat > /etc/apt/apt.conf.d/52iegao-unattended <<'CONF'
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "04:00";
Unattended-Upgrade::Remove-Unused-Dependencies "true";
CONF
systemctl enable --now unattended-upgrades

echo "== SSH：鍵だけでログイン"
if [ -s /root/.ssh/authorized_keys ]; then
  cat > /etc/ssh/sshd_config.d/60-iegao.conf <<'CONF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin prohibit-password
PubkeyAuthentication yes
MaxAuthTries 3
LoginGraceTime 30
X11Forwarding no
CONF
  sshd -t
  systemctl reload ssh || systemctl reload sshd
else
  echo "!! /root/.ssh/authorized_keys がありません。鍵を登録してから再実行してください（パスワードログインはまだ禁止していません）"
  exit 1
fi

echo "== 防火壁（ufw）"
ufw default deny incoming
ufw default allow outgoing
ufw limit 22/tcp comment 'SSH（連続接続は自動で制限）'
ufw allow 80/tcp comment 'HTTP（HTTPS への転送と証明書の取得）'
ufw allow 443/tcp comment 'HTTPS'
ufw allow 443/udp comment 'HTTP/3'
ufw --force enable

echo "== 不正ログインの自動ブロック（fail2ban）"
cat > /etc/fail2ban/jail.d/iegao.conf <<'CONF'
[sshd]
enabled = true
backend = systemd
maxretry = 5
findtime = 10m
bantime = 1h
CONF
systemctl enable --now fail2ban
systemctl restart fail2ban

echo "== スワップ 4GB（メモリが足りなくなったときの保険）"
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

echo "== 完了：ufw の状態"
ufw status verbose
