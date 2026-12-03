# 15. 本番環境の構成と運用開始手順

版：2026-11-28（架電開始目標 2026-11-30）。2026-11-30 に公開先を Netlify から Cloudflare に移行。費用は無料プランのみ。

> **2026-12-03 更新**：社長決定で、本番をエックスサーバー VPS 16GB（アプリ＋セルフホスト Supabase）へ移行する。構築・データ移行・切り替え・バックアップの手順は [deploy/xserver/README.md](../deploy/xserver/README.md)（P1-OPS-04）。切り替えが終わるまでは下記の構成のまま。

## 1. 構成

| 項目 | 内容 |
|---|---|
| アプリ | Cloudflare Workers（Free）の Worker `iegao-jinzai-crm`（OpenNext でビルド、`wrangler.jsonc`）→ https://iegao-jinzai-crm.tomoyann124.workers.dev 。GitHub 連携（Workers Builds）で `main` への反映時に自動公開。旧 Netlify（https://iegao-jinzai-crm.netlify.app）は無料クレジット切れで更新停止のため使わない |
| DB・認証 | Supabase（Free）プロジェクト `jinzai-crm`（東京 ap-northeast-1）。GitHub 連携で `main` へのマージ時に `supabase/migrations` を自動適用 |
| 発信 | 手持ちの電話（`CTI_MODE=manual`、本番の既定値）。Twilio は後日 |
| 環境変数（Cloudflare） | Settings → Variables and secrets（実行時。ビルド変数は不要）：`SUPABASE_URL`・`SUPABASE_ANON_KEY`（画面にも `<meta>` で渡す。anon は公開前提の鍵）、秘密は種類 Secret で `SUPABASE_SERVICE_ROLE_KEY`・`KINTONE_*`・`BREVO_API_KEY`・`SMS_GATEWAY_ACCOUNTS` など（社長が直接入力、リポジトリ・チャットに残さない）。`CTI_MODE=manual`・`MFA_ENFORCE=true`・`APP_TIMEZONE` は `wrangler.jsonc` の既定値。保存すると再ビルドなしで反映 |
| 認証設定（Supabase） | 新規登録オフ、Site URL = 本番 URL、Redirect URLs = 本番 URL + `/**` |

### 無料プランの制約

- DB 容量 500MB。顧客 25 万件で約 330MB の見込み。架電履歴が増えたら Pro（月 25 ドル）を検討
- 7 日間アクセスが無いと一時停止（ダッシュボードから再開可）
- 自動バックアップなし（顧客は kintone から再取り込みで復元可。架電履歴は失われうる）
- 標準メールは Supabase 組織のメンバー以外に届かず、テンプレート変更不可 → 招待・パスワード設定はリンク発行方式
- Cloudflare Workers Free：1 日 10 万リクエスト、1 リクエストの CPU 時間 10ms、Worker の大きさ 3MB（圧縮後。現在約 2.3MB）。サーバーは利用者に近い拠点（日本）で動くため、DB（東京）との往復が短い
- `main` へのマージ時の自動ビルドは月 3,000 分まで（1 回約 3 分）

## 2. 最初の管理者（社長）

1. Supabase → Authentication → Users → 「Add user」→「Send invitation」で本人のメールアドレスへ招待（Supabase 組織のメンバーには標準メールが届く）
2. SQL エディタで `select bootstrap_first_admin('メールアドレス', '氏名');`（管理者が 1 人もいない時だけ動く）
3. 招待メールのリンクを開くとパスワード設定画面になる（`/login` に # 付きで戻った場合も自動で `/auth/callback` に転送）
4. 初回ログイン時に多要素認証（認証アプリ）を登録

## 3. 架電担当者の追加

管理者設定 →「ユーザー管理」→「ユーザーを招待」→ 発行された招待リンクを本人へ直接送る（LINE 等）。本人がリンクを開いてパスワードを設定する。忘れた場合は同じ画面の「パスワード設定リンクを発行」。

## 4. 顧客データの投入

1. kintone で顧客アプリを CSV 出力（文字コードはどちらでも可）。**住宅ローン審査・借入・資産の列は出力しない**（年収は帯だけ取り込む）（含まれていても取り込み画面で除外される）
2. 管理者設定 →「顧客CSV取り込み」でファイルを選び、項目を対応付けて取り込む（25 万件で 10 分前後。途中で止まっても同じファイルで再実行すれば続きから反映）
3. 取り込んだ顧客は全員「利用許諾：未確認＝架電不可」。架電可能にするには、許諾の根拠を確認したうえで
   - CSV の許諾列を対応付けて根拠を記入して取り込む、または
   - 「個人情報・利用許諾管理」の一括登録（根拠必須・監査ログ記録）

### 顧客分析（性別・年代・居住地）

- CSV の「性別」「生年月日」（和暦可）または「年齢」を対応付けると取り込まれる。
- 分析 →「顧客分析（性別・年代・地域）」で、性別×年代、都道府県×年代の人数と架電成果を表示（管理者・PM・経営陣のみ。人数のみで個人は表示しない）。
- 「集計をコピー」で共有用テキスト（5人未満は「<5」）を作れる。AI に分析を依頼するときはこれだけを渡し、名簿は渡さない。
- 出身地（本籍・出生地）は職業安定法の指針で収集が禁止されているため扱わない。性別・年代は市場把握の集計用で、個別の求人紹介は本人の希望・経験で行う。

## 5. 架電

架電センター →「発信」で番号が表示される（スマホならタップで発信）。通話の結果に応じて「つながった／不在／話し中」→ 終話 → 架電結果を選んで保存。次の顧客は自動表示されるが、発信は必ず人が操作する。

架電可能時間は月〜金 10:00〜20:00（管理画面「架電ルール設定」で変更可）。

## 6. 変更の反映

`main` にマージすると、Supabase がマイグレーションを適用し、Cloudflare（Workers Builds）が再ビルドして公開する。

Workers Builds の設定：Build command `pnpm exec opennextjs-cloudflare build`、Deploy command `pnpm exec opennextjs-cloudflare deploy`、Production branch `main`。手元で確認する場合は `pnpm cf:preview`（`.dev.vars` に環境変数）。

### 公開先（URL）を変えたときにやること

1. Supabase → Authentication → URL Configuration：Site URL と Redirect URLs を新しい URL に
2. CRM の「DM 配信」→「返信の受け取りを設定」を押し直す（SMSGate の返信先が新しい URL になる）
3. 既に送った DM の反応リンクは古い URL のまま（古い公開先が動いている間は使える）
