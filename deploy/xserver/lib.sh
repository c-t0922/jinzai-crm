# shellcheck shell=bash disable=SC2034
# 共通設定（各スクリプトから source する）
IEGAO_DIR="${IEGAO_DIR:-/opt/iegao}"
SUPABASE_DIR="$IEGAO_DIR/supabase"
BACKUP_DIR="${BACKUP_DIR:-$IEGAO_DIR/backups}"
SECRETS_DIR="$IEGAO_DIR/secrets"
DB_CONTAINER="${DB_CONTAINER:-supabase-db}"

# データとして持ち出すスキーマ（業務データ・ログインユーザー・適用済みマイグレーションの記録）
DATA_SCHEMAS=(public auth supabase_migrations)
# auth のうち、移さないもの（Auth 自身の版管理・一時的なログイン状態）
AUTH_EXCLUDE=(auth.schema_migrations auth.sessions auth.refresh_tokens auth.flow_state auth.one_time_tokens auth.mfa_challenges auth.mfa_amr_claims auth.audit_log_entries)

log() { printf '[%s] %s\n' "$(date '+%F %T')" "$*"; }
die() { log "エラー: $*"; exit 1; }
# DB 管理者（supabase_admin）として psql を実行する（コンテナ内のローカル接続）
psql_admin() { docker exec -i "$DB_CONTAINER" psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q "$@"; }

# 全テーブルの件数を「スキーマ.テーブル 件数」で出す（照合用。正確な count(*)）
# 引数に接続先 URL を渡すと、その DB（例：Supabase クラウド）の件数を数える
table_counts() {
  local run=(psql_admin -At)
  [ -n "${1:-}" ] && run=(docker exec -i "$DB_CONTAINER" psql "$1" -v ON_ERROR_STOP=1 -q -At)
  "${run[@]}" <<'SQL'
select format('select %L || '' '' || count(*) from %I.%I;', n.nspname || '.' || c.relname, n.nspname, c.relname)
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where c.relkind in ('r') and not c.relispartition and n.nspname in ('public','auth','supabase_migrations')
  and (n.nspname || '.' || c.relname) not in ('auth.schema_migrations','auth.sessions','auth.refresh_tokens','auth.flow_state','auth.one_time_tokens','auth.mfa_challenges','auth.mfa_amr_claims','auth.audit_log_entries')
union all
select format('select %L || '' '' || count(*) from %I.%I;', n.nspname || '.' || c.relname, n.nspname, c.relname)
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where c.relkind = 'p' and n.nspname = 'public'
order by 1
\gexec
SQL
}

# 失敗したときに社長へメール（Brevo。app.env の BREVO_API_KEY・ALERT_EMAIL を使う。未設定なら何もしない）
notify() {
  local subject="$1" body="$2" key to from
  key="$(grep -E '^BREVO_API_KEY=' "$IEGAO_DIR/app.env" 2>/dev/null | cut -d= -f2-)"
  to="$(grep -E '^ALERT_EMAIL=' "$IEGAO_DIR/app.env" 2>/dev/null | cut -d= -f2-)"
  from="$(grep -E '^ALERT_FROM=' "$IEGAO_DIR/app.env" 2>/dev/null | cut -d= -f2-)"
  [ -n "$key" ] && [ -n "$to" ] && [ -n "$from" ] || { log "通知先が未設定のためメールは送りません: $subject"; return 0; }
  python3 - "$key" "$from" "$to" "$subject" "$body" <<'PY' || log "通知メールの送信に失敗しました"
import json, sys, urllib.request
key, frm, to, subject, body = sys.argv[1:6]
req = urllib.request.Request("https://api.brevo.com/v3/smtp/email", method="POST",
  data=json.dumps({"sender": {"email": frm, "name": "CRM サーバー"}, "to": [{"email": to}], "subject": subject, "textContent": body}).encode(),
  headers={"api-key": key, "content-type": "application/json", "accept": "application/json"})
urllib.request.urlopen(req, timeout=20).read()
PY
}
