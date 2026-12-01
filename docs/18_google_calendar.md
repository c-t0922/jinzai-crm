# 18. DM の予約を Google カレンダーに入れる（P2-DM-07）

DM の専用ページ（`/r/[token]`）でお客様が日時を予約すると、その瞬間に社長の Google カレンダーへ予定が入ります。
日時の変更・取り消し（「今は不要」「配信停止」など）をすると、古い予定は自動で消えます。

- 仕組み：CRM → 社長の Google アカウントの **Apps Script（ウェブアプリ）** → Google カレンダー。無料。
- 予定に入るのは「DM予約のお電話：〇〇様」（姓のみ）・時刻（30 分）・転職の時期だけです。電話番号やメモは入れません（CRM の架電センターで確認）。
- 失敗しても予約自体は CRM に記録されます（カレンダーに入らないだけ）。
- 西島さんのカレンダーにも出したい場合は、コードの `GUESTS` に西島さんの Google アカウントのメールアドレスを入れます（招待として届きます）。

## 設定手順（社長・約 10 分）

1. 予定を入れたい Google アカウントで https://script.google.com を開き、「新しいプロジェクト」を押す
2. 最初から入っているコードを全部消し、下の「コード」を貼り付ける
3. コードの `SECRET` の `'ここに合言葉'` を、**自分で決めた 20 文字以上の英数字**に書き換える（例：`k8Fq2…` のように適当に）。この合言葉は CRM にも入れます
4. 上の保存ボタン（💾）を押す
5. 右上の「デプロイ」→「新しいデプロイ」→ 種類の歯車から「ウェブアプリ」を選ぶ
   - 次のユーザーとして実行：**自分**
   - アクセスできるユーザー：**全員**
6. 「デプロイ」を押す。Google の確認が出たら「アクセスを承認」→ 自分のアカウント →「詳細」→「（安全ではないページ）に移動」→「許可」
7. 表示された **ウェブアプリの URL**（`https://script.google.com/macros/s/…/exec`）をコピーする
8. Cloudflare（Workers & Pages → iegao-jinzai-crm → 設定 → 変数とシークレット → ＋追加）に 2 つ登録して「デプロイ」
   - `GCAL_WEBHOOK_URL` ＝ 7 の URL（シークレットにチェック）
   - `GCAL_WEBHOOK_SECRET` ＝ 3 の合言葉（シークレットにチェック）

「アクセスできるユーザー：全員」でも、合言葉を知らない人は予定を入れられません。合言葉と URL はチャットに貼らないでください。

## コード

```javascript
// 人材CRM：DM の予約を Google カレンダーに入れる（docs/18_google_calendar.md）
const SECRET = 'ここに合言葉';   // CRM の GCAL_WEBHOOK_SECRET と同じ（20 文字以上）
const CALENDAR_ID = 'primary';   // 自分のメインのカレンダー。別のカレンダーならその ID
const GUESTS = '';               // 招待したい人のメール（例：'a@example.com,b@example.com'）。不要なら空のまま

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const p = JSON.parse(e.postData.contents);
    if (!SECRET || SECRET === 'ここに合言葉' || p.secret !== SECRET) return out({ ok: false, error: 'secret' });
    if (!/^[0-9a-f]{24}$/.test(p.key || '')) return out({ ok: false, error: 'key' });
    const cal = CALENDAR_ID === 'primary' ? CalendarApp.getDefaultCalendar() : CalendarApp.getCalendarById(CALENDAR_ID);
    const props = PropertiesService.getScriptProperties();
    const old = props.getProperty(p.key);
    if (old) {
      try { const ev = cal.getEventById(old); if (ev) ev.deleteEvent(); } catch (err) {}
      props.deleteProperty(p.key);
    }
    if (p.action === 'book') {
      const opt = { description: String(p.description || '') };
      if (GUESTS) opt.guests = GUESTS;
      const ev = cal.createEvent(String(p.title).slice(0, 100), new Date(p.start), new Date(p.end), opt);
      ev.addPopupReminder(10);
      props.setProperty(p.key, ev.getId());
    }
    return out({ ok: true });
  } finally {
    lock.releaseLock();
  }
}

function out(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
```

## 確認

CRM の DM 作成画面の「テスト送信」で届いたリンクから予約しても、テストなのでカレンダーには入りません。
本番の配信で最初の予約が入ったときに、カレンダーに予定が出ることを確認してください。
