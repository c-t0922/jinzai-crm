# エックスサーバー VPS での本番運用（P1-OPS-04）

2026-12-03 社長決定：CRM・LP（Next.js）とデータベース（Supabase をセルフホスト）を **エックスサーバー VPS 16GB**（円払い・定額）1 台にまとめる。
旧構成（Cloudflare Workers 無料＋Supabase クラウド無料）は、処理時間の上限で画面が止まる（Error 1102）・初回表示の待ち・DB が最小性能という課題があった。

## 構成

```
インターネット ──443──▶ Caddy（HTTPS 証明書を自動取得・更新）
                         ├─ /auth/v1/*・/rest/v1/* ─▶ Supabase API ゲートウェイ ─▶ Auth / PostgREST ─▶ PostgreSQL 17
                         └─ それ以外 ───────────────▶ CRM・LP（Next.js、常時起動）
```

- 外に開くのは 22（SSH・鍵のみ）・80・443 だけ。DB・API・管理画面（Studio）は外に公開しない（`docker-compose.iegao.yml`）。
- Supabase は公式のセルフホスト版（`self-hosted/v0.8.6`）を使い、CRM で使わない機能（ファイル保存・リアルタイム・Edge Functions・接続プール）は起動しない。
- アプリとデータが同じサーバーにあるため、1 回の DB 往復はほぼ 0。処理時間の上限もない。

| 場所 | 中身 |
|---|---|
| `/opt/iegao/repo` | このリポジトリ（main） |
| `/opt/iegao/supabase` | Supabase 一式＋`.env`（鍵。権限 600） |
| `/opt/iegao/app.env` | アプリの鍵（Brevo・SMS・kintone・カレンダー。権限 600） |
| `/opt/iegao/secrets/backup-passphrase` | バックアップの合言葉（社長も紙で保管） |
| `/opt/iegao/backups` | 毎晩の暗号化バックアップ（14 日分） |

## 最初の構築（1 回だけ）

1. 社長：エックスサーバー VPS 16GB を申し込む（Ubuntu 24.04、SSH Key は「自動生成」で鍵ファイルを保存）。ドメインもエックスサーバーで取得し、DNS の A レコードを VPS の IP に向ける。
2. エックスサーバーの管理画面「パケットフィルター」で 22・80・443 だけを許可（二重の防火壁）。管理画面のログインに「二段階認証」（Google Authenticator）を設定する。
3. SSH でサーバーに入り、リポジトリを取得（読み取り専用のデプロイキーを使う）：
   ```bash
   git clone git@github.com:c-t0922/jinzai-crm.git /opt/iegao/repo
   bash /opt/iegao/repo/deploy/xserver/01-harden.sh          # 安全設定
   DOMAIN=crm.example.jp bash /opt/iegao/repo/deploy/xserver/02-install.sh   # 一式を起動
   ```
4. `/opt/iegao/app.env` の空欄に、社長が Cloudflare に入れていた鍵を貼り付けて `cd /opt/iegao/supabase && docker compose up -d app`。
5. `/opt/iegao/secrets/backup-passphrase` の中身を社長が控える。

## データの引っ越し（Supabase クラウド → VPS）

クラウド側は**読むだけ**で何も変えない。予行演習（昼）→ 本番（夜、架電のない時間）の 2 回行う。

```bash
cd /opt/iegao/repo/deploy/xserver
# 接続文字列は Supabase の「Connect」→「Session pooler」。パスワードは画面に貼るだけで保存しない
CLOUD_DB_URL='postgresql://postgres.<ref>:<パスワード>@aws-0-ap-northeast-1.pooler.supabase.com:5432/postgres' ./dump-cloud.sh
./restore-data.sh backups/cloud-YYYYMMDD-HHMMSS/data.dump   # 今の VPS 側の中身は消える（先に自動バックアップ）
./compare-counts.sh backups/cloud-YYYYMMDD-HHMMSS/counts.txt  # 全テーブルの件数が 1 件でも違えば失敗
```

- ログインのパスワードはそのまま使える。鍵が変わるため、全員 1 回ログインし直しになる。
- 多要素認証（Google 認証）の登録は移さない。社長は切り替え後の初回ログインで登録し直す。

### 本番の切り替え（夜・約 15 分）

1. 架電・DM 配信をしていない時間に、旧画面での更新を止める（社長・西島さんに連絡）。
2. 上の 3 コマンドで最後の状態を移し、件数一致を確認。
3. 新しい URL でログイン・架電センター・DM 画面・LP を確認。
4. Cloudflare の Worker に変数 `REDIRECT_TO_ORIGIN=https://<新ドメイン>` を追加 → 旧 URL（workers.dev）はすべて新 URL の同じパスへ転送（配信済み DM の `/r/…` リンクも切れない）。
5. DM 画面の「返信の受け取りを設定」を押し直す（SMS の返信の受け取り先を新 URL に）。
6. 旧 Supabase は 1 週間そのまま残す（戻すときは 4 の変数を消すだけ）。

## 日々の運用

| 作業 | 方法 |
|---|---|
| main の変更を本番に反映 | 5 分ごとに自動（`iegao-deploy.timer`。main が変わったときだけ）。手動は `deploy-app.sh`。失敗したら前の版に自動で戻し、メールで知らせる |
| バックアップ | 毎晩 2:30 に自動（`iegao-backup.timer`）。手動は `backup.sh` |
| 復元 | `restore-data.sh backups/iegao-….tar.gpg`（件数がバックアップ時と一致するか自動で確認） |
| 見張り | 5 分ごと（`iegao-watchdog.timer`）：画面・DB の応答、ディスク、昨夜のバックアップ。異常が続くと `ALERT_EMAIL` にメール |
| サーバー丸ごとの保存 | エックスサーバーの「イメージ保存」（50GB まで無料・サーバーの外に保存）。週 1 回と、大きな変更の前に取る。壊れたときはその時点に丸ごと戻せる |
| 外からの見張り | サーバーごと止まったときのため、無料の外部監視で `https://<ドメイン>/api/health` を見る |
| DB の管理画面 | `ssh -L 8100:127.0.0.1:8100 root@<IP>` → http://127.0.0.1:8100（ユーザー名・パスワードは supabase/.env の DASHBOARD_*） |
| セキュリティ更新 | 毎日自動。必要なときは深夜 4 時に自動再起動 |

## 復元の確認（2026-12-03 試験環境で実施）

架空データ 2 万件で、バックアップ → DB を丸ごと削除 → 作り直し → 復元 → 全 68 テーブルの件数一致・同じパスワードでログインできることを確認。
業務シナリオの E2E は 33 件中 30 件合格（残り 3 件は試験環境の都合：テスト内の固定 URL・kintone の模擬件数・架空データの過去履歴）。
