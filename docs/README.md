# 設計書 索引（人材事業専用CRM）

版：v0.1 ドラフト（2026-11-27）。図は Mermaid 記法（GitHub 上でそのまま図として表示されます）。

| # | ドキュメント | 内容 |
|---|---|---|
| 01 | [要件定義書](01_requirements.md) | 目的・スコープ・機能要件・非機能要件 |
| 02 | [システム全体構成図](02_system_architecture.md) | 構成図・架電シーケンス・環境・セキュリティ構成 |
| 03 | [画面遷移図](03_screen_transition.md) | 遷移図・画面一覧・架電センターレイアウト・ショートカット・カラー |
| 04 | [営業業務フロー](04_business_flow.md) | 全体フロー・架電結果→自動アクション表・引き継ぎ・許諾フロー |
| 05 | [ER図](05_er_diagram.md) | ER図・テーブル定義・制約・インデックス |
| 06 | [権限マトリクス](06_permission_matrix.md) | メニュー・操作権限、3層チェック方式 |
| 07 | [API設計書](07_api_design.md) | 共通仕様・エンドポイント・Webhook・CTIインターフェース |
| 08 | [ディレクトリ構成](08_directory_structure.md) | リポジトリ構成とルール |
| 09 | [開発タスク一覧](09_task_list.md) | Phase 0〜4 のタスク・依存・規模 |
| 10 | [外部サービス連携情報一覧](10_external_integrations.md) | 必要な情報・担当・時期、環境変数 |
| 11 | [想定運用コスト](11_operating_cost.md) | 月額・初期費用の概算 |
| 12 | [テスト計画](12_test_plan.md) | 業務シナリオ・異常系・負荷・KPI計算式 |
| 13 | [未確定事項・仮仕様](13_open_questions.md) | 確認事項と仮仕様 |
| 14 | [運用手順](14_operations.md) | バックアップ・復元・定期確認 |
| 15 | [本番環境の構成と運用開始手順](15_production_setup.md) | Cloudflare・Supabase（無料）、最初の管理者、招待、CSV 取り込み、手動発信 |
| 16 | [kintone API 取り込み](16_kintone_api_import.md) | 読み取り専用の安全設計、APIトークンの発行手順、所要時間 |
| 17 | [UI・UX 改善（2026-11-30）](17_ux_improvement.md) | 問題点、改善後の画面構成・動線、デザインの決まり、改善前後の比較 |
| 18 | [DM の予約を Google カレンダーへ](18_google_calendar.md) | Apps Script の設定手順・コード、空き時間だけを予約枠に出す設定 |
| 19 | [KPI を毎晩スプレッドシートへ](19_kpi_spreadsheet.md) | 書き出す項目と定義、設定手順（約 5 分）、止め方 |
| 20 | [外部 HP・LP からの問い合わせ連携](20_web_inquiries.md) | 受信の仕組み、新規反響・通知、集客経路の分類、経路別 KPI の定義、運用手順 |

**ChatGPT・Codex と共有する仕様**（機密を除いた共有用）はリポジトリ直下の [`shared/`](../shared/README.md)：
PROJECT・ARCHITECTURE・API_CONTRACT（外部連携仕様）・TASKS・CHANGELOG・BRAND_GUIDELINES。

プロジェクト全体のルール・禁止事項はリポジトリ直下の [CLAUDE.md](../CLAUDE.md) を参照。
