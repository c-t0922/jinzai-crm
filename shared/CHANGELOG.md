# CHANGELOG.md — 共有仕様の変更履歴

共有ドキュメント（特に [API_CONTRACT.md](API_CONTRACT.md)）の変更を新しい順に書く。API の互換性が壊れる変更は `schemaVersion` を上げ、移行期間を設ける。

## 2026-12-17 — v1 初版（Claude Code）

- 追加：問い合わせ受信 API `POST /api/webhooks/inquiries`（schemaVersion `"1"`）
  - 認証：`Authorization: Bearer <API キー>`（本番用 `iegao_live_…`／テスト用 `iegao_test_…`）
  - 重複防止：`eventId`（同じ本文の再送は 200 `duplicate`、中身違いは 409）
  - 消失防止：CRM 側の受付箱。取り込み失敗時は 202 `queued`（再送不要）
  - 形式エラーは 400 と項目別の理由。同意なしは 400 `CONSENT_REQUIRED`（保存しない）
  - ブラウザからの直接送信は 403
- 追加：集客経路コード一覧（API_CONTRACT.md §7）と分類の順番
- 追加：共有ドキュメント一式（PROJECT・ARCHITECTURE・TASKS・CHANGELOG・BRAND_GUIDELINES）
