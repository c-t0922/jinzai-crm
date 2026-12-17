# shared/ — ChatGPT・Codex・Claude Code の共通仕様書

IEGAOキャリアの集客〜売上を 3 つの AI で分担して作るための、**機密情報を除いた共有用ドキュメント**です。
別のプロジェクト（Codex のサイト用リポジトリ、ChatGPT のプロジェクト）には、このフォルダのファイルをそのまま渡してください。

| ファイル | 内容 | 主な更新者 |
|---|---|---|
| [PROJECT.md](PROJECT.md) | 事業概要・全体方針・役割分担 | 社長（Claude Code が整理） |
| [ARCHITECTURE.md](ARCHITECTURE.md) | システム全体構成（サイト・CRM・外部サービス） | Claude Code・Codex |
| [API_CONTRACT.md](API_CONTRACT.md) | 外部連携仕様（問い合わせフォーム → CRM）。サンプルコード付き | Claude Code |
| [TASKS.md](TASKS.md) | 3 チームの実装タスク・進捗 | 各チーム |
| [CHANGELOG.md](CHANGELOG.md) | 共有仕様の変更履歴 | 変更した人 |
| [BRAND_GUIDELINES.md](BRAND_GUIDELINES.md) | ブランド・表現・デザインの方針 | ChatGPT・Codex（社長承認） |

## 書かないもの（必ず守る）

- API キー・パスワード・トークン・管理画面の URL・アカウント名
- 個人情報（実在の氏名・電話番号・メール・住所など）。例は架空の値だけ
- 社内の売上実績・顧客数の詳細など、社外に出せない数字

## 更新のルール

- API の項目・意味・エラーを変えるときは、**API_CONTRACT.md と CHANGELOG.md を同じ変更で更新**し、相手側に知らせる。
- 未確定の事項は「未決」と書き、勝手に確定扱いにしない。
- CRM 内部の詳しい設計（DB・権限・画面）は CRM リポジトリの `docs/`（索引 `docs/README.md`）にあり、ここには重ねて書かない。
