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
| 15 | [本番環境の構成と運用開始手順](15_production_setup.md) | Netlify・Supabase（無料）、最初の管理者、招待、CSV 取り込み、手動発信 |
| 16 | [kintone API 取り込み](16_kintone_api_import.md) | 読み取り専用の安全設計、APIトークンの発行手順、所要時間 |

プロジェクト全体のルール・禁止事項はリポジトリ直下の [CLAUDE.md](../CLAUDE.md) を参照。
