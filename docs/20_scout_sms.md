# 20. 朝のスカウトSMSの自動配信・本日の架電（P1-SCOUT-01〜08）

2026-12-17 社長の「IEGAO CAREER SMS自動配信・架電連携・営業管理CRM 統合実装指示書」に基づく。
既存の DM 配信（dm_campaigns / dm_recipients / 専用ページ /r/[token] / SMSGate / SMSのやり取り）を使い回し、
「毎朝の配信 1 回 ＝ scout_runs 1 行 ＝ dm_campaigns（scout = true）1 つ」として自動で作る。

## 流れ

1. **6:45（開始 15 分前）** 1 分ごとのジョブが `scout_run_ensure` で今日の対象を確定（設定の件数、前回の未送信は先頭に繰り越し）。
2. **7:00〜9:00** ジョブが毎分、終了時刻までに送り切る速さ（1 分最大 10 件）で `scout_claim` → 送信 → `scout_record_results`。
3. 送信成功と同時に `scout_call_items` に入り、「本日の架電」（/today）に並ぶ（失敗は入らない）。
4. 専用ページの行動は `lp_events`（表示・ボタン・診断・予約）。送信 15 秒以内の表示・ボット UA は数えない。初回表示・予約で通知。
5. 返信は `scout_classify_reply` で ①面談／②診断／③興味なし／停止／折り返し／要確認 に分類（`dm_sms_inbound` から）。
6. 架電センターで「留守番電話」を保存すると、留守電SMSを 1 人 1 日 1 回だけ自動送信（`vm_sms_claim`、実際の架電記録が必要）。
7. 9:00 を過ぎたら締めて、送りきれなかった数を管理者・PM に通知（`scout_run_finish`）。

## 定期実行（cron）

| 環境 | 方法 | 設定 |
|---|---|---|
| Cloudflare Workers（現在の本番） | `wrangler.jsonc` の `triggers.crons = ["* * * * *"]`。`cf-worker.ts` の `scheduled()` が `/api/jobs/scout-tick` を呼ぶ | 追加の秘密は不要（合言葉は SUPABASE_SERVICE_ROLE_KEY から自動で作る）。リンクの URL は管理画面で設定を保存したときの URL（または APP_ORIGIN） |
| Xserver VPS（移行後） | systemd timer か cron で毎分 `curl -X POST -H "authorization: Bearer $JOB_SECRET" https://<ドメイン>/api/jobs/scout-tick` | `JOB_SECRET`（24 文字以上）と `APP_ORIGIN` を環境変数に設定 |

- Cloudflare 無料プランの Cron は毎分実行が可能（1 回の処理は CPU 上限内に収まるよう 1 分最大 10 件）。
- ジョブ用の DB 関数は service_role からだけ呼べる（CLAUDE.md 5 章）。

## テストモード

SMS の送信手段が「送らない設定（SMS_MODE=mock）」のときは、配信を `test_mode` として記録し、画面に「テスト」と表示する。
実際には送らず、送ったことにもしない（本番の送信済みとは混ざらない）。テストモードの環境だけ、SMS管理画面の「動作の確認」で配信時刻を待たずに動かせる。
本番で端末が未設定の場合は「送れていません（端末未設定）」を表示して送らない。

## 送れる量（重要）

今のスマホ方式は **端末 1 台・1 日 150 件**（DM配信の設定）。朝のスカウト・留守電SMS・個別返信・手動の一斉配信は同じ枠を使う。
スカウト文面はリンク込みで約 2 通分（70 文字で 1 通）。「留守電SMS・個別返信のために残す通数」を設定しないと、朝の配信で枠を使い切る。
1 日 300 件以上にするには端末を増やすか SMS 配信会社（SMSLINK 等。未契約）が必要。

## 権限

| 操作 | 管理者 | PM | 架電担当 |
|---|---|---|---|
| 本日の架電を見る・架電する・返信の分類を直す | ○ | ○ | ○ |
| SMS管理を見る | ○ | ○ | – |
| 設定・文面の変更、自動配信オン、再開、緊急停止の解除 | ○ | – | – |
| 一時停止・緊急停止・自動配信オフ | ○ | ○ | – |
