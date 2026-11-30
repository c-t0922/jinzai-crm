# 16. kintone API 取り込み（P2-KTN-01・2026-11-30）

kintone の顧客アプリを REST API で直接読み取り、CRM に取り込む。CSV 取り込み（15 章）と同じ処理・同じ照合キーを使う。

## kintone に影響しない理由（安全設計）

| 対策 | 内容 |
|---|---|
| 読み取り専用のトークン | API トークンには **「レコード閲覧」だけ**を付与する。追加・編集・削除は kintone 側で拒否される |
| GET のみの実装 | `src/server/integrations/kintone/live.ts` の通信関数は `method: "GET"` 固定。POST/PUT/DELETE は存在しない（単体テストでソースを検査） |
| 負荷をかけない | 1 回 500 件・1 リクエストずつ順番に・間に 0.3 秒待つ。25 万件で約 500 回（上限は 1 アプリ 1 日 10,000 回） |
| offset を使わない | `$id > 前回の最後 order by $id asc limit 500` で進むため、件数が多くても kintone 側の検索が重くならない |
| ローン・資産項目は読まない | フィールド名・コードに「ローン・借入・審査・資産」等を含む項目は取得対象から除外し（年収は社長判断で帯だけ取り込む。docs/13 E12）、kintone から読み取りもしない |
| 個人情報をブラウザ・ログに出さない | 取得と DB 反映はサーバー内で完結。画面には件数と伏せ字のサンプルのみ。ログはジョブID・件数・kintone のエラーコードのみ |
| 途中再開・二重登録なし | 最後に反映した `$id` を `sync_jobs.resume_after` に保存。同じアプリ番号＋レコード番号は更新扱い（CSV で入れた顧客も同様） |

## 社長の作業（初回のみ・約 5 分）

1. kintone で顧客アプリを開き、右上の歯車（アプリの設定）→「設定」タブ →「API トークン」
2. 「生成する」→ アクセス権は **「レコード閲覧」だけにチェック**（ほかは外す）→「保存」
3. **「アプリを更新」を押す**（押さないとトークンが有効にならない）
4. Netlify（iegao-jinzai-crm）→ Project configuration → Environment variables に次の 3 つを追加
   - `KINTONE_BASE_URL` … `https://○○○.cybozu.com`（kintone の URL の先頭部分）
   - `KINTONE_APP_ID` … アプリの URL `/k/123/` の数字
   - `KINTONE_API_TOKEN` … 2 で生成したトークン（チャットには貼らない）
5. Netlify の Deploys →「Trigger deploy」で再デプロイ（環境変数の反映）
6. CRM の「顧客取り込み」→「kintone に接続して確認」→ 対応付け → 試しに変換 → 取り込む

任意：IP アドレス制限・Basic 認証がある場合は接続確認で 403 になる。Basic 認証は `KINTONE_BASIC_AUTH`（`ユーザー:パスワード`）、ゲストスペースのアプリは `KINTONE_GUEST_SPACE_ID` を設定する。IP 制限は Netlify の送信元 IP が固定でないため、無料プランでは許可登録できない（その場合は CSV 取り込みを使う）。

## 所要時間と無料枠

- 25 万件で 20〜40 分（Netlify 無料のサーバーは米国、DB は東京のため）。画面を開いたままにする。閉じても「続きから再開」できる。
- Netlify 関数の呼び出しは 1 回の全件取り込みで約 500 回（無料枠：月 12.5 万回）。Supabase 無料枠 500MB の範囲（25 万件で約 330MB 見込み）。

## 開発

- `KINTONE_MODE=mock`（開発の既定）で架空の 1,234 件（`KINTONE_MOCK_TOTAL` で変更可）。本番（`NODE_ENV=production`）ではモックは使わない。
- テスト：`tests/unit/kintone-import.test.ts`（GET のみ・ページング・除外項目）、`supabase/tests/rls.test.sql`（権限・再開位置・二重登録なし）、`tests/e2e/kintone-import.spec.ts`。
