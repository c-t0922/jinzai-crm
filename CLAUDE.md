# CLAUDE.md — 人材事業専用CRM（仮称：IEGAO Talent CRM）

このファイルは本プロジェクトで開発を行う Claude Code および開発者全員が守るルールです。
設計の詳細は `docs/` 配下を参照してください（索引：`docs/README.md`）。

---

## 1. プロジェクトの目的（要約）

- 住宅事業の kintone 顧客データ（約25万件）のうち、**人材事業への利用許諾が確認できたデータのみ**を活用し、
  架電 → アポイント → キャリア面談 → 求人紹介 → 成約 → 売上 までを一元管理する営業基盤を作る。
- 最重要機能は **架電センター**（1画面で架電業務が完結すること）。
- 見た目だけ完成している状態を完成とみなさない。`docs/12_test_plan.md` の業務シナリオが通って初めて完成。

## 2. 技術方針

| 項目 | 採用 | 備考 |
|---|---|---|
| フレームワーク | Next.js（App Router） | 実装開始時点の安定版を確認して固定 |
| 言語 | TypeScript（`strict: true`） | `any` 禁止。やむを得ない場合は理由コメント |
| UI | Tailwind CSS + shadcn/ui（形式） | デザイントークンは `src/app/globals.css` の `@theme` に集約。shadcn のレジストリに接続できない環境のため、同じ構成（radix-ui＋cva）で `src/components/ui/` に手書きしている |
| アイコン | Lucide Icons | |
| グラフ | Recharts | |
| DB | Supabase（PostgreSQL） | スキーマ変更は必ずマイグレーションファイルで行う |
| 認証 | Supabase Auth | 管理者ロールは MFA 必須 |
| ホスティング | Vercel | |
| バリデーション | Zod | API 入出力・フォームで共通スキーマを使う |
| テスト | Vitest / Playwright / pgTAP（RLS） | |
| タイムゾーン | Asia/Tokyo | DB は `timestamptz` で保存し、表示時に JST 変換 |
| 言語 | 日本語 | UI 文言・ドキュメント・コミットメッセージ本文は日本語可 |

### アーキテクチャ原則

1. **権限は3層でチェックする**：画面（メニュー表示）／API（Route Handler・Server Action）／DB（RLS）。画面だけの制御は禁止。
2. **外部サービスはアダプタ経由**：CTI・kintone・LP・通知は `src/server/integrations/<service>/` にインターフェースと実装を分離する。
   CTI は `CtiProvider` インターフェースを実装したモジュール（`mock` / `twilio` …）を差し替えられること。
3. **大量データ前提**：顧客一覧・ログ系は必ずサーバーサイドページネーション（キーセット方式を優先）。全件をフロントに取得しない。
4. **冪等性**：架電結果登録・同期・Webhook は冪等キー（`idempotency_key` / 外部ID のユニーク制約）で二重登録を防ぐ。
5. **基本情報と活動履歴の分離**：`contacts` は属性のみ。架電・面談・選考などの活動は別テーブル。
6. **ステータス・選択肢はマスタ化**：架電結果・選考ステータス・割り当て優先順位などはコードに直書きせず、設定テーブルで変更可能にする。
7. **未計測は未計測と表示**：分母が 0 または対象データが無い KPI は「—（未計測）」と表示し、0% と表示しない。

## 3. 禁止事項（必ず守る）

- ❌ **本番の個人情報を開発・テスト・AIプロンプト・ログ・GitHub に入れない。** 開発環境は `supabase/seed/` の架空データのみ。
- ❌ **APIキー・トークン・パスワードをコミットしない。** `.env.local` は gitignore。`.env.example` にはキー名のみ記載。
- ❌ **既存 kintone への更新・削除処理を実装・実行しない**（別途、社長の書面承認があるまで）。kintone 連携は読み取り専用。
- ❌ **利用許諾が不明な顧客を架電可能にしない。** 初期値は常に「架電不可」。
- ❌ **住宅ローン審査結果・借入状況・資産情報を人材営業のターゲティング条件にしない。** これらの項目は同期対象外（マッピング不可）とする。年収は 2026-11-30 の社長判断で対象とし、金額は持たず帯（`contacts.income_band`）だけ保存する（`docs/13_open_questions.md` E12）。借入額（自社 LP の本人申告）も同日の社長判断でランク付け・リスト管理用に帯（`contacts.debt_band`）だけ保存する（E13）。CIC/JICC 等の信用情報・事前審査の状況や結果は引き続き取り込まない。
- ❌ 電話番号・メールが一致しただけで別人を自動統合しない（重複候補として提示のみ）。
- ❌ 架電結果保存後に**自動発信しない**（次の顧客の表示までは自動、発信は必ず人の操作）。
- ❌ 通話録音は、告知・同意の運用が確定し設定で有効化されるまで**デフォルト無効**。
- ❌ 外部サービス（Twilio・kintone本番・LP本番・通知）への本番接続は、Phase 1 では行わない。モックモードで開発する。
- ❌ 未確定の仕様を本番運用ルールとして勝手に確定しない。設定可能にするか「仮仕様」として `docs/13_open_questions.md` に記載する。
- ❌ 画面上だけの権限制御、クライアント側だけのバリデーション。
- ❌ 過度なグラデーション・装飾、テンプレート的な AI 生成風デザイン。

## 4. 個人情報の取り扱いルール

- ログ（アプリログ・エラー監視）に氏名・電話番号・メールを出力しない。ID のみ出力する。
- 画面表示は「利用目的に必要な項目のみ」。電話番号は架電担当者には架電中以外マスキング（例：`090-****-1234`）。
- CSV 出力は権限者のみ。出力時は `export_logs` に出力者・条件・件数を必ず記録する。
- 架電開始 API は、**発信直前にサーバー側で** 利用許諾・架電禁止・ロック状態を再確認する。
- 削除・訂正依頼は `consents` / `suppression_list` / 監査ログに履歴を残して処理する。

## 5. コーディング規約

- ディレクトリ構成は `docs/08_directory_structure.md` に従う。
- ドメインロジックは `src/server/domain/` に置き、UI コンポーネントから直接 DB を叩かない。
- DB アクセスは Supabase クライアント（サーバー側）経由。`service_role` キーはバッチ・同期ジョブ以外で使わない。
- 命名：DB は `snake_case`、TS は `camelCase`、型・コンポーネントは `PascalCase`。
- 日時は `timestamptz`。日付境界の集計は JST（`Asia/Tokyo`）で行う。
- 金額は整数（円）で保存する。
- 新しいテーブルを作ったら：RLS 有効化・ポリシー作成・インデックス検討・ER図更新・pgTAP テスト追加 をセットで行う。

## 6. UI/UX ルール

- 白基調 + ネイビー/ブルー系アクセント。ステータス色は `docs/03_screen_transition.md` のカラー定義に統一。
- 架電センターは 1366×768 で主要操作がスクロールなしで収まること。
- すべての画面にローディング・空データ・エラーの状態を用意する。
- 主要操作にはキーボードショートカットを用意し、フォーカスリングを消さない。
- 実装後は自分でブラウザで画面を確認し（PC・1366×768・スマホ幅）、操作性・エラー表示を検証して改善する。

## 7. 開発の進め方

- フェーズ：Phase 1（CRM基盤・架空データ）→ Phase 2（kintone/CTI）→ Phase 3（人材事業管理）→ Phase 4（LP/AI）。
- タスクは `docs/09_task_list.md` の ID（例：`P1-CALL-03`）で管理し、コミット・PR に ID を含める。
- 新規リポジトリ作成・push・PR 作成・Phase の開始前には **社長に確認を取る**。
- 未確定事項は `docs/13_open_questions.md` に追記し、まとめて確認する。

## 7.5 AI 3 チームの分担（2026-12-17 社長方針）

- **ChatGPT**：戦略・SEO/AIO/GEO 戦略・記事・コピー・集客分析。**Codex**：HP・LP・記事メディア・診断・フォーム実装・SEO 技術・アクセス解析。**Claude Code（このリポジトリ）**：CRM・営業管理・kintone・SMS・架電・面談・選考・成約・KPI・売上分析、外部 HP・LP からの問い合わせの**受信側**。
- HP・LP・記事メディアはこのリポジトリで作らない（重複実装しない）。
- 共有仕様は `shared/`（PROJECT・ARCHITECTURE・API_CONTRACT・TASKS・CHANGELOG・BRAND_GUIDELINES）。**受信 API（`src/lib/web-inquiry.ts`・`/api/webhooks/inquiries`）を変えたら `shared/API_CONTRACT.md` と `shared/CHANGELOG.md` を同じ PR で更新**する。`shared/` には API キー・個人情報・本番 URL・アカウント名を書かない。
- 流入元は UTM・参照元ドメイン・本人申告だけで分類し、推測しない。不明を AI 経由として集計しない。

## 8. よく使うコマンド

```bash
pnpm db:start       # ローカル Supabase 起動（Docker 必須）
pnpm db:reset       # マイグレーション適用＋架空データ投入（25 万件。少量なら pnpm seed --contacts=20000）
pnpm dev            # 開発サーバー（http://127.0.0.1:3000）
pnpm test           # 単体テスト（Vitest）
pnpm db:test        # RLS・権限テスト（pgTAP）
pnpm test:e2e       # E2E 業務シナリオ・異常系（Playwright。架空データ投入済みのローカル DB が前提）
pnpm lint && pnpm typecheck
pnpm exec tsx --env-file=.env.local scripts/perf-search.ts   # 検索性能（P95）確認
```

- Next.js 16 では Middleware が **Proxy**（`src/proxy.ts`）に改名されている。実装前に `node_modules/next/dist/docs/` を確認すること（AGENTS.md）。
- ローカルの夜間・日曜は架電時間帯の制限で発信できない。開発時は `call_rules.calling_hours.enforce` を false にする（管理画面「架電ルール設定」でも変更可）。本番では必ず true。
