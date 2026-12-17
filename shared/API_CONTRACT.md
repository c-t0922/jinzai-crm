# API_CONTRACT.md — 外部連携仕様（HP・LP・記事メディア → 人材CRM）

- 版：**v1（schemaVersion `"1"`）** ／ 最終更新：2026-12-17 ／ 管理：Claude Code（CRM 側）
- 対象：Codex が制作する HP・LP・キャリア情報メディア・キャリア診断 LP の **問い合わせフォーム → CRM** の連携
- この文書は ChatGPT・Codex・Claude Code で共有する。**API キー・個人情報・本番の管理画面 URL は書かない**。
- 仕様を変えるときは、この文書と [CHANGELOG.md](CHANGELOG.md) を同じ変更で更新する（CRM 側の実装：`src/lib/web-inquiry.ts`・`src/app/api/webhooks/inquiries/route.ts`）。

---

## 0. 全体の流れ

```mermaid
sequenceDiagram
  participant U as ご本人（ブラウザ）
  participant S as Codex のサイト（サーバー側）
  participant Q as 送信待ち箱（Codex 側の DB）
  participant C as 人材CRM
  U->>S: フォーム送信（API キーはブラウザに無い）
  S->>Q: ① 本文と eventId を先に保存
  S-->>U: 「受け付けました」（CRM の結果を待たない）
  S->>C: ② POST /api/webhooks/inquiries（Bearer キー）
  C->>C: 受付箱に保存 → 顧客・問い合わせを作成 → 担当者へ通知
  C-->>S: 201 created / 200 duplicate / 202 queued
  S->>Q: ③ 送信済みにする（失敗なら後で同じ本文を再送）
```

- **API キーはサイトのサーバー側（環境変数）だけに置く**。HTML・ブラウザの JavaScript・GitHub に書かない。ブラウザから CRM を直接呼ぶと 403 になる（`Origin` ヘッダー付きは拒否）。
- 送信が失敗しても消えないように、**サイト側で先に保存してから送る**（§8 送信待ち箱）。CRM 側も届いたものは先に受付箱へ保存してから処理する。

## 1. エンドポイント

| 環境 | URL | 使う API キー | 届いたデータ |
|---|---|---|---|
| 本番 | `https://<CRM のドメイン>/api/webhooks/inquiries` | 本番用 `iegao_live_…` | 顧客・問い合わせを作成し、担当者へ通知。KPI に入る |
| 接続テスト | 本番と同じ URL | テスト用 `iegao_test_…` | 形式チェック・重複判定まで本番と同じ。**顧客は作らず通知もしない**。KPI に入らない。CRM の「新規反響 → テスト送信」タブで確認できる |
| CRM 開発者のローカル | `http://127.0.0.1:3000/api/webhooks/inquiries` | ローカル DB で発行したキー | 架空データのみ |

- `<CRM のドメイン>` とキーは、CRM の管理画面「Web問い合わせ連携（APIキー）」で管理者が確認・発行し、社長から Codex 側の担当者へ安全な方法で渡す（チャット・GitHub・ドキュメントに貼らない）。
- まず **テスト用キーで接続確認 → 本番用キーに差し替え** の順で進める。

| 項目 | 値 |
|---|---|
| HTTP メソッド | `POST` |
| Content-Type | `application/json`（UTF-8） |
| 認証 | `Authorization: Bearer <API キー>` |
| 本文の上限 | 64KB |
| タイムアウトの目安 | 送信側は 10 秒で打ち切って再送扱い |
| CORS | なし（サーバー間通信専用） |

## 2. 認証

- キーの形式：`iegao_live_` または `iegao_test_` ＋ 43 文字（英数字・`-`・`_`）。CRM はハッシュだけを保存し、照合する。
- キーは送信元（サイト）ごとに発行する。漏れた・担当が変わったときは管理画面で **停止 → 新しいキーを発行**。切り替えは「新キー発行 → サイトの環境変数を差し替え → 旧キー停止」の順で行えば受付が途切れない（有効なキーは複数持てる）。
- 送信元のサーバーの環境変数名の推奨：`IEGAO_CRM_API_URL`、`IEGAO_CRM_API_KEY`。

## 3. リクエスト形式

```json
{
  "schemaVersion": "1",
  "eventId": "8f0b1c1e-5f3a-4c55-9d4e-2a7c0f1b9e21",
  "sourceSite": "iegao-career-web",
  "formType": "diagnosis",
  "submittedAt": "2026-12-17T10:15:00+09:00",
  "ownOrigins": ["https://career.example.jp"],
  "customer": {
    "externalCustomerId": "site-user-123",
    "name": "山田 太郎",
    "nameKana": "ヤマダ タロウ",
    "phone": "090-1234-5678",
    "email": "taro@example.com",
    "age": 24,
    "prefecture": "神奈川県",
    "city": "横浜市",
    "currentJob": "不動産営業",
    "employmentType": "full_time",
    "currentIncomeBand": "300",
    "desiredIncomeBand": "500",
    "consultation": "20代で年収を上げたい。営業経験2年。",
    "preferredContactMethod": "phone",
    "preferredContactTime": "平日19時以降",
    "preferredMeetingSlots": [{ "start": "2026-12-20T19:00:00+09:00", "end": "2026-12-20T19:30:00+09:00" }],
    "preferredMeetingNote": "オンライン希望"
  },
  "consent": {
    "privacyPolicyAgreed": true,
    "contactAgreed": true,
    "privacyPolicyVersion": "2026-12",
    "consentTextVersion": "contact-form-v1",
    "agreedAt": "2026-12-17T10:14:50+09:00"
  },
  "marketing": {
    "firstTouch": {
      "at": "2026-12-15T21:00:00+09:00",
      "landingUrl": "https://career.example.jp/articles/salary-20s",
      "referrerUrl": "https://chatgpt.com/",
      "utm": { "source": "chatgpt.com", "medium": null, "campaign": null, "content": null, "term": null }
    },
    "lastTouch": {
      "at": "2026-12-17T10:10:00+09:00",
      "landingUrl": "https://career.example.jp/diagnosis",
      "referrerUrl": "https://www.google.com/",
      "utm": null
    },
    "inquiryPageUrl": "https://career.example.jp/diagnosis/result",
    "articleId": "salary-20s",
    "articleTitle": "20代で年収を上げる方法",
    "diagnosis": { "id": "career-5q", "resultCode": "sales-up", "resultLabel": "営業で年収アップ型", "summary": null },
    "selfReportedChannel": null
  }
}
```

※ 上の氏名・電話番号・メールは例示用の架空の値。

### 3.1 項目一覧

**必須**：`schemaVersion`・`eventId`・`sourceSite`・`submittedAt`・`customer.name`・（`customer.phone` か `customer.email` のどちらか）・`consent.privacyPolicyAgreed`（`true` であること）。それ以外は任意。

**任意項目は「取得できないものは送らない（または `null`）」**。CRM では「未取得」と表示する。**AI で推測した値・自動で補った値は送らない**（例：名前から性別・年齢を推測、職種から年収を推測、文章から希望を推測、はすべて不可）。

| 項目 | 型・形式 | 必須 | 説明 |
|---|---|---|---|
| `schemaVersion` | `"1"` | ○ | この仕様の版 |
| `eventId` | 文字列 8〜100（英数字と `.` `_` `:` `-`） | ○ | **送信ごとの一意な ID（冪等キー）**。フォーム送信時に 1 回だけ作り（UUID 推奨）、再送でも変えない |
| `sourceSite` | 英小文字・数字・`.` `_` `-`（〜60） | ○ | 送信元サイトの識別子（例 `iegao-career-web`・`iegao-career-media`・`iegao-diagnosis-lp`）。サイトを増やすときは CRM 側に連絡 |
| `formType` | `inquiry` / `diagnosis` / `meeting_request` / `other` | | 省略時 `inquiry` |
| `submittedAt` | ISO 8601（タイムゾーン付き） | ○ | ご本人が送信した日時 |
| `ownOrigins` | URL の配列（〜10） | | 自社サイトのドメイン。参照元が自社サイトのときは流入元として扱わない |
| `customer.externalCustomerId` | 〜100 | | サイト側の会員 ID 等（あれば）。**同じサイトの同じ ID は同じ顧客として CRM でまとめる**。ID が無い場合、電話番号・メールが同じでも自動でまとめず「重複候補」にする |
| `customer.name` | 〜100 | ○ | 氏名（姓と名の間に空白があれば分けて保存） |
| `customer.nameKana` | 〜100 | | フリガナ |
| `customer.phone` | 日本の電話番号 | △ | ハイフン有無どちらでも可。CRM で `+81…` に揃える。読めない番号は 400 |
| `customer.email` | メールアドレス | △ | |
| `customer.age` | 整数 15〜99 | | ご本人が入力した年齢 |
| `customer.prefecture` | 都道府県名（「東京都」等 47 のいずれか） | | 居住エリア |
| `customer.city` | 〜100 | | 市区町村 |
| `customer.currentJob` | 〜100 | | 現在の職種（自由記述） |
| `customer.employmentType` | `full_time` `contract` `dispatch` `part_time` `self_employed` `executive` `civil_servant` `homemaker` `student` `unemployed` `other` | | 雇用形態 |
| `customer.currentIncomeBand` | 年収の帯（下表） | | 現在の年収。**金額ではなく帯で送る** |
| `customer.desiredIncomeBand` | 年収の帯（下表） | | 希望年収 |
| `customer.consultation` | 〜2,000 | | 相談内容 |
| `customer.preferredContactMethod` | `phone` `sms` `email` `line` `any` | | 希望する連絡手段。CRM の一覧で最初に表示し、担当者はこれを優先する |
| `customer.preferredContactTime` | 〜200 | | 連絡の希望時間帯（例「平日19時以降」） |
| `customer.preferredMeetingSlots` | `[{start, end?}]`（〜5 件） | | 面談の希望日時（ISO 8601） |
| `customer.preferredMeetingNote` | 〜200 | | 面談の希望（自由記述） |
| `consent.privacyPolicyAgreed` | 真偽 | ○ | 個人情報の取扱い（プライバシーポリシー）への同意。**`true` 以外は受け付けない（400 `CONSENT_REQUIRED`、保存もしない）** |
| `consent.contactAgreed` | 真偽 | | 電話・SMS・メールでの連絡への同意。`true`＝連絡可、`false`＝連絡しない、省略＝未確認（CRM では**架電不可のまま**） |
| `consent.privacyPolicyVersion` | 〜50 | | 同意したプライバシーポリシーの版 |
| `consent.consentTextVersion` | 〜50 | | フォームの同意文言の版 |
| `consent.agreedAt` | ISO 8601 | | 同意した日時 |
| `marketing.firstTouch` | 流入（下表） | | **初回流入**：その端末で最初にサイトに来たとき |
| `marketing.lastTouch` | 流入（下表） | | **最終流入**：問い合わせたセッションの入口（サイト内の移動ではなく、外から入ってきた時点）。省略時は初回と同じとみなす |
| `marketing.inquiryPageUrl` | URL | | 問い合わせを送ったページ |
| `marketing.articleId` / `articleTitle` | 〜100 / 〜200 | | 問い合わせにつながった記事（記事から来た場合） |
| `marketing.diagnosis` | `{id, resultCode, resultLabel, summary}` | | 診断結果。**サイトがご本人に表示した結果そのもの**（AI が別途推測した属性は入れない） |
| `marketing.selfReportedChannel` | 経路コード（§5） | | フォームの「何で知りましたか」でご本人が選んだ経路。参照元・UTM が無いときだけ CRM が使う |

**流入（firstTouch / lastTouch）**

| 項目 | 説明 |
|---|---|
| `at` | その流入の日時（ISO 8601） |
| `landingUrl` | 最初に開いたページ（ランディングページ）の URL |
| `referrerUrl` | 参照元 URL（`document.referrer`）。**参照元が無かったときは `null` か `""` を必ず入れる**（項目ごと省略すると「記録なし＝流入元不明」と区別できない） |
| `utm` | `{source, medium, campaign, content, term}`（各〜200）。ランディング URL の `utm_*` をそのまま |

**年収の帯**：`u100`（100万円未満）／`100`（100万円台）／`200`／`300`／`400`／`500`／`600`／`700`／`800`／`900`（900万円台）／`1000plus`（1,000万円以上）。

### 3.2 してはいけないこと

- 送られてきた項目以外（未定義の項目）を付けない → 400（項目名の打ち間違いを早く見つけるため）。
- 住宅ローンの審査結果・借入状況・資産・信用情報は**送らない**（CRM でも保存しない方針）。
- 年収を金額で送らない（帯だけ）。
- AI で推測した属性・流入元を送らない。流入元が分からないときは `firstTouch` を省略する（CRM が「流入元不明」にする）。

## 4. レスポンス

成功時（JSON）：

| HTTP | `status` | 意味 | 送信側の扱い |
|---|---|---|---|
| 201 | `created` | 受け付けて取り込んだ | 送信済みにする |
| 200 | `duplicate` | 同じ `eventId`・同じ中身をすでに受け付けている（再送） | 送信済みにする |
| 202 | `queued` | 受付箱に保存したが取り込みに失敗。CRM の管理者が再処理する | 送信済みにする（再送不要） |

```json
{ "status": "created", "inquiryId": "6c1f…", "test": false, "requestId": "0f4e…" }
```

- `inquiryId` は CRM 内の問い合わせ ID（`queued` のときは `null`）。サイト側に保存しておくと問い合わせの照合に使える。
- `test` はテスト用キーで送ったとき `true`。
- `requestId` は CRM 側の調査用 ID。不具合の連絡時に添える。

エラー時：

```json
{ "error": { "code": "VALIDATION_ERROR", "message": "項目の形式が正しくありません", "details": [{ "path": "customer.phone", "message": "日本の電話番号として読み取れません" }] }, "requestId": "…" }
```

`details` には項目の場所と理由だけが入る（入力値そのものは返さない）。

## 5. エラーコードと再送

| HTTP | `code` | 原因 | 再送 |
|---|---|---|---|
| 400 | `INVALID_JSON` | 本文が JSON でない | しない（実装を直す） |
| 400 | `VALIDATION_ERROR` | 項目の形式違反（`details` 参照） | しない。直して**同じ `eventId` で**送り直すと取り込まれる。CRM の管理画面にも「形式エラー」として 30 日残る |
| 400 | `CONSENT_REQUIRED` | `consent.privacyPolicyAgreed` が `true` でない | しない（フォームで同意を必須にする）。CRM には保存されない |
| 401 | `UNAUTHENTICATED` | キーが無い・違う・停止済み | 自動再送は止めて担当者に知らせる。キーを直したら送信待ち箱から再送 |
| 403 | `BROWSER_NOT_ALLOWED` | ブラウザから直接送った（`Origin` ヘッダーあり） | しない（サーバーから送る） |
| 409 | `IDEMPOTENCY_CONFLICT` | 同じ `eventId` で中身が違う | しない。**再送では本文を作り直さず、保存した本文をそのまま送る** |
| 413 | `PAYLOAD_TOO_LARGE` | 64KB 超 | しない |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | `Content-Type` が JSON でない | しない |
| 429 / 5xx / タイムアウト / 通信エラー | `INTERNAL_ERROR` ほか | 一時的な障害 | **する**（§8 の間隔で、同じ本文・同じ `eventId`）。`Retry-After` があれば従う |

## 6. 重複登録の防止（冪等性）

- `eventId` が冪等キー。CRM は `eventId` ごとに 1 件しか作らない。
- 同じ `eventId` を再送したとき：中身が同じ → 200 `duplicate`（前回の `inquiryId` を返す）／中身が違う → 409。
- 「中身が同じ」の判定は JSON の内容で行う（キーの順番は関係ない）。**`submittedAt` などを再送時に作り直すと 409 になる**ので、最初に作った本文を保存して使い回す。
- 同じ人が別の日にもう一度問い合わせた場合は、別の `eventId` で送る（CRM では別の問い合わせとして記録し、`externalCustomerId` が同じなら同じ顧客に付ける）。

## 7. 流入元の分類（CRM 側のルール）

CRM は届いた `utm.source`・`referrerUrl` のドメイン・`selfReportedChannel` だけを使い、次の順で経路を決める（**推測はしない**）。

1. `utm.source` が経路マスタの utm_source と一致 → その経路
2. `referrerUrl` のドメインが経路マスタのドメインと一致（長い一致を優先。`gemini.google.com` は Google 自然検索ではなく Gemini）
3. 一致しない参照元・UTM → 「その他」
4. 参照元も UTM も無い → ご本人の申告（`selfReportedChannel`）があればそれ
5. それも無い → 「直接アクセス」／流入の記録（`firstTouch`）自体が無い → 「流入元不明」

経路コード（2026-12-17 時点。CRM の管理画面「集客経路・集客費用」で追加できる。追加したら CRM 側から共有する）：

| コード | 経路 | ドメイン（例） | utm_source |
|---|---|---|---|
| `housing_list` | 既存住宅反響リスト | – | – |
| `sms` | SMS | – | `sms` |
| `call` | 架電 | – | – |
| `google_organic` | Google自然検索 | google.com, google.co.jp | `google` |
| `bing_organic` | Bing自然検索 | bing.com | `bing` |
| `chatgpt` | ChatGPT | chatgpt.com, chat.openai.com | `chatgpt.com`, `chatgpt`, `openai` |
| `gemini` | Gemini | gemini.google.com | `gemini` |
| `perplexity` | Perplexity | perplexity.ai | `perplexity` |
| `other_ai` | その他生成AI | copilot.microsoft.com, claude.ai 等 | `copilot`, `claude` 等 |
| `instagram` / `tiktok` / `x_twitter` / `youtube` / `note` | 各 SNS | instagram.com / tiktok.com / x.com・t.co / youtube.com / note.com | 同名 |
| `referral` | 友人紹介 | – | `referral`, `friend` |
| `partner` | 業務提携 | – | `partner` |
| `direct` / `other` / `unknown` | 直接アクセス / その他 / 流入元不明 | – | – |

**サイト側へのお願い**
- 自社で配る URL（SNS のプロフィール、SMS、提携先、紹介用リンク）には必ず `utm_source` を付ける（例 `?utm_source=instagram&utm_medium=social&utm_campaign=profile`）。
- 生成 AI のアプリ（スマホアプリ等）から来た人は参照元が残らないことが多く、その場合は「直接アクセス」になる。**それを AI 経由として扱わない**（CRM の集計も同じ）。
- ChatGPT 検索は外部リンクに `utm_source=chatgpt.com` を付けることがある。ランディング URL の UTM はそのまま `utm` に入れる。

## 8. 送信失敗時にデータを消さない仕組み（送信待ち箱）

サイト側に「送信待ち箱」（DB のテーブル等）を作り、**フォームを受けた時点で保存 → 送信 → 結果で更新** する。

| 列 | 内容 |
|---|---|
| `event_id` | 冪等キー（UUID） |
| `body` | CRM に送る JSON（文字列のまま保存し、再送でも同じものを送る） |
| `status` | `pending` / `sent` / `failed_permanent` |
| `attempts` / `next_attempt_at` / `last_http_status` | 再送の管理 |

- 再送の間隔の目安：1 分 → 5 分 → 30 分 → 2 時間 → 6 時間 → 以後 6 時間ごと、**72 時間まで**。それでも送れなければ担当者に知らせる（個人情報はアラートに入れず `event_id` だけ）。
- `sent` になった行の `body` は 30 日以内に消す（個人情報を二重に持ち続けない）。
- `failed_permanent`（400・409 等）は担当者が原因を直してから送り直す。

## 9. サンプルコード

### 9.1 curl（接続テスト）

```bash
# キーはコマンド履歴に残さないよう環境変数から読む
curl -sS -X POST "$IEGAO_CRM_API_URL" \
  -H "Authorization: Bearer $IEGAO_CRM_API_KEY" \
  -H "Content-Type: application/json" \
  --data-binary @sample.json
```

### 9.2 TypeScript（Next.js App Router のサーバー側）

```ts
// lib/crm.ts（サーバー専用。"server-only" を付けてブラウザに混ざらないようにする）
import "server-only";

export type CrmResult =
  | { kind: "sent"; status: number; inquiryId: string | null }
  | { kind: "retry"; status: number | null; retryAfterSec?: number }
  | { kind: "permanent"; status: number; code: string };

/** 保存済みの本文（文字列）をそのまま送る。再送でも同じ文字列を使うこと */
export async function sendToCrm(body: string): Promise<CrmResult> {
  const url = process.env.IEGAO_CRM_API_URL!;
  const key = process.env.IEGAO_CRM_API_KEY!;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
      body,
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    const json = (await res.json().catch(() => ({}))) as { inquiryId?: string | null; error?: { code?: string } };
    if (res.status === 200 || res.status === 201 || res.status === 202) return { kind: "sent", status: res.status, inquiryId: json.inquiryId ?? null };
    if (res.status === 429 || res.status >= 500) return { kind: "retry", status: res.status, retryAfterSec: Number(res.headers.get("retry-after")) || undefined };
    if (res.status === 401) return { kind: "retry", status: 401 }; // キー設定ミス。担当者に知らせつつ送信待ち箱に残す
    return { kind: "permanent", status: res.status, code: json.error?.code ?? "UNKNOWN" };
  } catch {
    return { kind: "retry", status: null }; // タイムアウト・通信エラー
  }
}
```

```ts
// app/api/contact/route.ts（フォームの送信先。ブラウザはここに送り、CRM には直接送らない）
import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { sendToCrm } from "@/lib/crm";
import { outbox } from "@/lib/outbox"; // サイト側の送信待ち箱（DB）。実装はサイトの DB に合わせる

export async function POST(req: Request) {
  const form = await req.json(); // ここでサイト側の入力チェック（必須・形式・同意）も行う
  if (form.privacyPolicyAgreed !== true) return NextResponse.json({ error: "同意が必要です" }, { status: 400 });

  const eventId = randomUUID();
  const body = JSON.stringify({
    schemaVersion: "1",
    eventId,
    sourceSite: "iegao-career-web",
    formType: form.formType ?? "inquiry",
    submittedAt: new Date().toISOString(),
    ownOrigins: process.env.SITE_ORIGIN ? [process.env.SITE_ORIGIN] : undefined,
    customer: {
      name: form.name,
      nameKana: form.nameKana || null,
      phone: form.phone || null,
      email: form.email || null,
      age: form.age ? Number(form.age) : null,
      prefecture: form.prefecture || null,
      currentJob: form.currentJob || null,
      currentIncomeBand: form.currentIncomeBand || null,
      desiredIncomeBand: form.desiredIncomeBand || null,
      consultation: form.consultation || null,
      preferredContactMethod: form.preferredContactMethod || null,
      preferredContactTime: form.preferredContactTime || null,
    },
    consent: {
      privacyPolicyAgreed: true,
      contactAgreed: form.contactAgreed === true,
      privacyPolicyVersion: process.env.PRIVACY_POLICY_VERSION ?? null,
      consentTextVersion: "contact-form-v1",
      agreedAt: new Date().toISOString(),
    },
    marketing: form.attribution ?? {}, // 9.3 で集めた firstTouch / lastTouch など
  });

  await outbox.insert({ eventId, body, status: "pending", attempts: 0, nextAttemptAt: new Date() }); // ① 先に保存
  const r = await sendToCrm(body); // ② すぐに 1 回送る
  await outbox.recordResult(eventId, r); // ③ 結果を記録（retry なら次回時刻を設定）
  // ご本人には CRM の結果に関係なく「受け付けました」と返す（送信待ち箱に残っているため消えない）
  return NextResponse.json({ ok: true });
}
```

```ts
// 再送（cron 等で 1 分ごと）。pending かつ next_attempt_at を過ぎたものを、保存した本文のまま送る
const DELAYS_MIN = [1, 5, 30, 120, 360];
export async function retryPending() {
  for (const row of await outbox.due(50)) {
    const r = await sendToCrm(row.body);
    if (r.kind === "sent") await outbox.markSent(row.eventId, r.inquiryId);
    else if (r.kind === "permanent") await outbox.markPermanent(row.eventId, r.status, r.code); // 担当者に通知（event_id だけ）
    else {
      const elapsedH = (Date.now() - row.createdAt.getTime()) / 3_600_000;
      if (elapsedH > 72) { await outbox.markPermanent(row.eventId, r.status ?? 0, "GAVE_UP"); continue; }
      const waitMin = r.retryAfterSec ? Math.ceil(r.retryAfterSec / 60) : DELAYS_MIN[Math.min(row.attempts, DELAYS_MIN.length - 1)];
      await outbox.scheduleRetry(row.eventId, new Date(Date.now() + waitMin * 60_000));
    }
  }
}
```

### 9.3 ブラウザでの流入の記録（推測しない）

```ts
// 全ページで読み込む。記録するのはランディング URL・参照元・UTM・日時だけ（推測はしない）
type Touch = { at: string; landingUrl: string; referrerUrl: string | null; utm: Record<string, string | null> | null };

function currentTouch(): Touch {
  const u = new URL(location.href);
  const utm = Object.fromEntries(["source", "medium", "campaign", "content", "term"].map((k) => [k, u.searchParams.get(`utm_${k}`)]));
  const ref = document.referrer && new URL(document.referrer).host !== location.host ? document.referrer : null; // 自社サイト内の移動は参照元にしない
  return { at: new Date().toISOString(), landingUrl: u.origin + u.pathname + u.search, referrerUrl: ref, utm: Object.values(utm).some(Boolean) ? utm : null };
}

// 初回流入：その端末で一度だけ保存。最終流入：セッションの入口ごとに保存
if (!localStorage.getItem("iegao_first_touch")) localStorage.setItem("iegao_first_touch", JSON.stringify(currentTouch()));
if (!sessionStorage.getItem("iegao_last_touch")) sessionStorage.setItem("iegao_last_touch", JSON.stringify(currentTouch()));

// フォーム送信時に添える（サーバーの /api/contact へ）
export function attribution(extra: { articleId?: string; articleTitle?: string; diagnosis?: object } = {}) {
  const parse = (s: string | null) => (s ? JSON.parse(s) : null);
  return {
    firstTouch: parse(localStorage.getItem("iegao_first_touch")),
    lastTouch: parse(sessionStorage.getItem("iegao_last_touch")),
    inquiryPageUrl: location.origin + location.pathname,
    ...extra,
  };
}
```

- Cookie・ローカル保存の利用はプライバシーポリシーに記載する（内容は ChatGPT 側の文面担当と調整）。
- 流入の記録が取れなかった（保存が無効など）ときは `firstTouch` を送らない → CRM で「流入元不明」になる。

## 10. セキュリティ要件

1. API キーはサーバー側の環境変数（Secret）に置く。HTML・JavaScript・リポジトリ・ログ・チャットに書かない。
2. CRM へはサイトのサーバーから HTTPS で送る。ブラウザからの直接送信は CRM が拒否する。
3. ログ（サイト・CRM とも）に氏名・電話番号・メール・相談内容を出さない。出すのは `eventId`・`requestId`・HTTP ステータスだけ。
4. フォームにはいたずら対策（入力欄の罠＝ハニーポット、送信回数の制限など）を入れる。外部サービス（有料・アカウント作成が要るもの）を使う場合は事前に社長へ確認する。
5. 同意：プライバシーポリシーへの同意を必須にし、連絡への同意は別のチェックで取る。同意文言・ポリシーの版を `consent` に入れる。
6. 送信待ち箱の本文は送信済みから 30 日以内に消す。
7. キーが漏れた疑いがあるときは、すぐに CRM の管理画面で停止して新しいキーを発行する。

## 11. CRM 側で受け取った後（参考）

- 顧客（`contacts`）を新規作成し、利用許諾・重複候補・流入の記録を作る。担当者を順番に割り当て（設定時）、担当者と管理者・PM に通知する。
- 「新規反響（Web問い合わせ）」画面に表示され、希望の連絡手段・時間帯、初回対応までの経過時間、面談予約・実施、成約の状況を追える。
- 「集客経路別KPI」画面で、経路別・記事/LP 別に 問い合わせ → アポ → 面談 → 求人紹介 → 選考 → 内定 → 入社 → 成約 → 売上 と、集客費用からの単価を確認できる。

## 12. 動作確認チェックリスト（Codex 側）

- [ ] テスト用キーで送信 → 201 `created`・`test: true` が返る
- [ ] 同じ本文を再送 → 200 `duplicate`
- [ ] 電話番号を不正にして送信 → 400 `VALIDATION_ERROR`（`details` に `customer.phone`）
- [ ] キーを変えて送信 → 401
- [ ] CRM の「新規反響 → テスト送信」タブに表示される（CRM 側で確認）
- [ ] CRM を止めた想定（URL を一時的に変える）で送信 → 送信待ち箱に `pending` で残り、URL を戻すと再送で `sent` になる
- [ ] 本番用キーに差し替え、社内の担当者が架空のテスト問い合わせを 1 件送って通知・表示を確認（確認後、CRM 側で状況を「無効」にする）
