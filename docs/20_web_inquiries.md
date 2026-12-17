# 20. 外部 HP・LP からの問い合わせ連携（P4-01・02・07・08）

2026-12-17 社長指示「AI集客プロジェクト共有・開発体制について」。HP・LP・記事メディア・キャリア診断は Codex が制作し、
その問い合わせを CRM が受け取って営業・成約まで管理する。送信側（Codex）向けの仕様は [shared/API_CONTRACT.md](../shared/API_CONTRACT.md)。
この文書は CRM 内部の仕組みと運用手順。

## 1. 受信の流れ

```mermaid
sequenceDiagram
  participant S as サイトのサーバー（Codex）
  participant R as Route Handler /api/webhooks/inquiries
  participant D as DB（web_inquiry_receive）
  S->>R: POST（Bearer キー・JSON）
  R->>R: Origin 拒否・形式チェック（Zod、src/lib/web-inquiry.ts）・電話番号を E.164 に
  alt 形式エラー
    R->>D: web_inquiry_reject（キーが正しければ受付箱に invalid で保存。同意なしは保存しない）
    R-->>S: 400
  else 正しい形式
    R->>D: web_inquiry_receive（キー照合 → 受付箱に保存 → 取り込み）
    D->>D: 顧客・電話・取得元・利用許諾・重複候補・担当・問い合わせ・通知（web_inquiry_process）
    D-->>R: created / duplicate / queued（取り込み失敗。受付箱に残る）
    R-->>S: 201 / 200 / 202
  end
```

- 未ログインの送信元から呼ぶため、Route Handler は anon キーで DB 関数（security definer）だけを呼ぶ（`service_role` は使わない）。
- 取り込み処理は関数内のサブトランザクションで実行し、失敗したら取り込みだけを取り消して受付箱（`web_inquiry_inbox`）に `failed` で残す。管理者が「Web問い合わせ連携」画面で「再処理」する。
- 取り込み済みの受付箱は本文（個人情報）を消し、eventId と結果だけを残す（再送の重複判定に使う）。
- ログには `requestId` と DB のエラーコードだけを出す。

## 2. 顧客・同意・担当

| 項目 | 扱い |
|---|---|
| 顧客 | 問い合わせごとに新しい顧客（`primary_source = 'lp'`、`source_detail` に送信元サイト）。同じサイトの同じ `externalCustomerId` は同じ顧客に付ける。電話・メールが一致する既存顧客は**重複候補**にするだけ（6 人以上で共通の番号は除く、E11） |
| 利用許諾 | プライバシーポリシー同意＋連絡同意 → 許諾（`consents.basis = 'web_form'`）。連絡同意 false → 拒否。未回答 → 記録しない（未確認＝架電不可） |
| 年収 | 帯で受け取り（`web_inquiries.current/desired_income_band`、100 万円刻み）、顧客の `income_band` にも入れる（500 万円以上は `500plus`） |
| 年齢 | 問い合わせ時の年齢を保存し、顧客の `birth_year`（概算）にも入れる |
| 担当 | `call_rules.web_inquiry_routing.assignee_user_ids` の順番で割り当て（`assignments` も作る＝架電センター・顧客一覧で見える）。空なら担当なし |
| 通知 | 担当者と管理者・PM の `notifications`（題名は経路、本文は希望の連絡手段・時間帯だけ）。全画面ヘッダーの「未対応の問い合わせ」（1 分ごと・ブラウザ→DB）、新規反響画面は 15 秒ごと＋ PC 通知 |

## 3. 画面

| 画面 | パス | 権限 |
|---|---|---|
| 新規反響（Web問い合わせ） | `/inquiries`（タブ：未対応・対応中／すべて／新規オーガニック／生成AI経由／直接・流入元不明／テスト送信） | 管理者・PM・TL・架電・CA（経営陣は個人情報を見ないため不可） |
| 問い合わせの詳細 | `/inquiries/[id]`（入力内容・同意・流入・対応・面談） | 同上（RLS：担当・閲覧可能な顧客分） |
| 集客経路別KPI | `/analytics/channels` | 管理者・PM・経営陣 |
| Web問い合わせ連携（APIキー） | `/admin/lp` | 管理者 |
| 集客経路・集客費用 | `/admin/inquiry-channels` | 管理者・PM |

## 4. KPI の定義

[集客経路別KPI] で、期間内（JST）に起きた出来事を「その顧客の経路」で数える。

| 指標 | 数え方 |
|---|---|
| 新規問い合わせ | 期間内に受信した Web 問い合わせ（テスト除く）。経路は問い合わせごと |
| アポ獲得 | 期間内に登録されたアポ（取消除く） |
| 面談予約 / 面談実施 | 面談日が期間内のアポ（取消除く）／そのうち実施 |
| 求人紹介 | 期間内に登録された応募（applications） |
| 選考 | 期間内に書類選考・一次面接・最終面接へ進んだ応募（応募ごとに 1） |
| 内定 | 期間内に内定へ進んだ応募 |
| 入社 | 入社日が期間内の成約 |
| 成約 | 内定承諾日が期間内の成約（placements） |
| 売上 | 売上確定日が期間内の売上（返金除く） |
| 単価 | 集客費用 ÷ 問い合わせ／面談実施／成約。費用未入力・件数 0 は「未計測」 |

顧客の経路：最初の Web 問い合わせの初回流入（画面で最終流入に切り替え可）。Web 問い合わせが無い顧客は kintone 由来なら「既存住宅反響リスト」、それ以外は「流入元不明」。

## 5. 運用手順（社長・管理者）

1. 本番反映後、管理者設定「Web問い合わせ連携（APIキー）」で **テスト用キー**を発行し、Codex 側の担当者へ安全な方法で渡す（チャット・GitHub に貼らない）。
2. Codex 側の接続確認（shared/API_CONTRACT.md §12）が済んだら **本番用キー**を発行して渡す。テスト用キーは停止してよい。
3. 同じ画面の「担当の割り当てと通知」で担当候補と初回対応の目安（分）を設定する。
4. 「集客経路・集客費用」で月ごとの費用を入力する（オーガニックで費用ゼロの月は 0 と入力。未入力は未計測）。
5. 毎日：新規反響画面とヘッダーの未対応件数を確認。「受け付けたが処理できなかった問い合わせ」が出たら原因を確認して再処理。

## 6. テスト

- 単体：`tests/unit/web-inquiry.test.ts`（形式・同意・電話番号・冪等判定・単価）
- DB：`supabase/tests/web_inquiries.test.sql`（キーの権限・重複・中身違い・分類・同意・テストキー・失敗時の受付箱・RLS・KPI）
- E2E：`tests/e2e/inquiries.spec.ts`（受信 → 新規反響 → 担当・初回対応 → KPI、鍵なし・ブラウザからの拒否）
