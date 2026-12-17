# ARCHITECTURE.md — システム全体構成

最終更新：2026-12-17

## 1. 全体図

```mermaid
flowchart LR
  subgraph AI["生成AI・検索"]
    G[Google 検索 / AI 検索]
    O[ChatGPT / Gemini / Perplexity]
    SNS[Instagram / TikTok / X / YouTube / note]
  end
  subgraph Site["集客サイト（Codex 担当）"]
    HP[HP・LP・キャリア診断]
    MED[キャリア情報メディア（記事）]
    FORM[問い合わせフォーム（サーバー側）]
    OUT[(送信待ち箱)]
  end
  subgraph CRM["人材CRM（Claude Code 担当）"]
    API[受信 API /api/webhooks/inquiries]
    INBOX[(受付箱)]
    DB[(顧客・問い合わせ・活動)]
    UI[新規反響・架電センター・面談・選考・成約]
    KPI[集客経路別 KPI]
  end
  KT[kintone（住宅の反響リスト・読み取り専用）]
  SMS[SMS 送信（社用 Android）]
  G & O & SNS --> HP & MED
  HP & MED --> FORM --> OUT -->|HTTPS + API キー| API --> INBOX --> DB
  KT -->|取り込み| DB
  DB --> UI --> SMS
  DB --> KPI
```

## 2. 構成要素

| 要素 | 担当 | 技術・置き場所 | 備考 |
|---|---|---|---|
| HP・LP・記事メディア・診断 | Codex | Codex 側で決定（例：Next.js 等） | 技術選定・ホスティングは Codex。費用が出る場合は社長に事前確認 |
| 問い合わせフォーム（サーバー側） | Codex | サイトのサーバー | API キーはここの環境変数だけ。送信待ち箱で再送 |
| アクセス解析・AI 検索モニタリング | Codex | Codex 側 | 個人を特定しない集計に限る |
| 人材 CRM | Claude Code | Next.js（App Router）＋ TypeScript、Supabase（PostgreSQL・東京）、Cloudflare Workers | 社内スタッフ専用（ログイン必須、管理者は二段階認証） |
| 受信 API | Claude Code | `POST /api/webhooks/inquiries` | 仕様は [API_CONTRACT.md](API_CONTRACT.md) |
| 住宅の反響リスト | 既存 | kintone | CRM からは読み取りのみ（書き込み・削除はしない） |
| SMS 配信 | Claude Code | 社用 Android 端末＋送信アプリ | 1 日の上限あり |

## 3. データの持ち方（CRM）

- **顧客（contacts）**：氏名・連絡先・居住地などの属性だけ。年収は金額でなく帯。
- **問い合わせ（web_inquiries）**：Web からの問い合わせ 1 件ごとの記録（相談内容・希望連絡・同意・初回／最終流入・記事・診断結果・対応状況）。
- **活動**：架電・アポ（面談予約）・面談・求人紹介（応募）・選考・内定・成約・売上は別テーブル。
- **集客経路マスタ**：経路の一覧と分類の決まり（管理画面から追加可能）。**集客費用**は経路×月で入力。
- 個人を特定しない KPI の書き出し（Google スプレッドシート）は CRM から毎晩自動。

## 4. 環境

| 環境 | 用途 | データ |
|---|---|---|
| 本番 CRM | 実運用 | 実データ（外部へ出さない） |
| 本番 CRM ＋テスト用キー | Codex の接続確認 | 顧客を作らない（テスト送信として記録） |
| CRM のローカル開発 | Claude Code の開発 | 架空データのみ |
| サイトの開発・プレビュー | Codex の開発 | 架空データのみ。CRM にはテスト用キーで送る |

## 5. セキュリティの基本

- 通信は HTTPS。CRM の受信 API は API キー（ハッシュ照合）で認証し、ブラウザからの直接送信を拒否。
- 権限は CRM の画面・API・DB の 3 層でチェック。経営陣ロールは個人情報を見ずに KPI だけ見られる。
- ログに個人情報を出さない。API キー・個人情報はリポジトリに入れない。
