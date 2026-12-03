# 18. DM の予約を Google カレンダーに入れ、Meet の URL を送る（P2-DM-07・P2-DM-08・P2-DM-15）

DM の専用ページ（`/r/[token]`）でお客様が日時を予約すると、その瞬間に社内の Google カレンダー（【アポ】人材面談）へ **Google Meet 付きの予定**が入り、
**Meet の URL がご本人に自動で届きます**（SMS で配信した人には同じ端末から SMS、メールで配信した人にはメール）。
日時を変更したときは同じ予定の時刻が変わり（URL は同じ）、新しい日時で案内し直します。取り消し（「今は不要」「配信停止」など）をすると予定は消えます。
予約し直した方がページを開き直すと「Google Meet に参加する」ボタンも表示されます。

- 仕組み：CRM → 社長の Google アカウントの **Apps Script（ウェブアプリ）** → Google カレンダー。無料。
- 予定に入るのは「DM予約の面談：〇〇様」（姓のみ）・時刻（30 分）・転職の時期・Meet の URL だけです。電話番号やメモは入れません（CRM の架電センターで確認）。
- Meet の URL は 1 つの予約につき 1 回だけ送ります（同じ予約で二重に送らない）。
- 失敗しても予約自体は CRM に記録されます（カレンダーに入らないだけ）。
- 西島さんのカレンダーにも出したい場合は、コードの `GUESTS` に西島さんの Google アカウントのメールアドレスを入れます（招待として届きます）。
- **担当者の空き時間だけを出す（P2-DM-15）**：コードの `BUSY_CALENDARS` に西島さんの Google アカウントのメールアドレスを入れると、
  専用ページの予約枠から **西島さんの Google カレンダーで予定が入っている時間を除き、空いている時間だけ** をお客様に出します。
  予約ボタンを押した瞬間にもう一度確認するので、ページを開いたあとに予定が入っても、その時間には予約できません。
  CRM が受け取るのは「何時から何時まで埋まっているか」だけで、予定の件名・中身は受け取りません。
  連携の状態は CRM の「DM配信」画面の「専用ページの予約カレンダー」に表示されます（連携中／未設定／確認できません）。
  Google から空き状況を読めないときは、予約を止めないように受付枠を全部出します。

## 設定手順（社長・約 10 分）

1. 予定を入れたい Google アカウントで https://script.google.com を開き、「新しいプロジェクト」を押す
2. 最初から入っているコードを全部消し、下の「コード」を貼り付ける
3. コードの `SECRET` の `'ここに合言葉'` を、**自分で決めた 20 文字以上の英数字**に書き換える（例：`k8Fq2…` のように適当に）。この合言葉は CRM にも入れます
4. 上の保存ボタン（💾）を押す
4-2. 左の「サービス」の **＋** →「Google Calendar API」を選んで「追加」（Meet の URL を作るのに必要）
4-3. 予定を入れるカレンダーの ID を `CALENDAR_ID` に入れる：Google カレンダーの設定 → 左の「【アポ】人材面談」→「カレンダーの統合」の **カレンダー ID**（`…@group.calendar.google.com`）をコピー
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
// 人材CRM：DM の予約を Google カレンダー（Google Meet 付き）に入れる（docs/18_google_calendar.md）
// 使う前に、左の「サービス」の ＋ から「Google Calendar API」を追加してください。
const SECRET = 'ここに合言葉';   // CRM の GCAL_WEBHOOK_SECRET と同じ（20 文字以上）
const CALENDAR_ID = 'primary';   // 【アポ】人材面談 のカレンダー ID（…@group.calendar.google.com）。'primary' なら自分のメイン
const GUESTS = '';               // 招待したい社内の人のメール（例：'a@example.com,b@example.com'）。不要なら空のまま
const BUSY_CALENDARS = '';       // 空き時間だけを予約枠に出す担当者のメール（例：西島さんの Google アカウント）。複数はカンマ区切り。空なら枠を絞らない

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const p = JSON.parse(e.postData.contents);
    if (!SECRET || SECRET === 'ここに合言葉' || p.secret !== SECRET) return out({ ok: false, error: 'secret' });
    if (p.action === 'busy') return out(busy(p.timeMin, p.timeMax));
    if (!/^[0-9a-f]{24}$/.test(p.key || '')) return out({ ok: false, error: 'key' });
    const props = PropertiesService.getScriptProperties();
    const old = props.getProperty('ev:' + p.key);

    if (p.action === 'cancel') {
      if (old) { try { Calendar.Events.remove(CALENDAR_ID, old); } catch (err) {} props.deleteProperty('ev:' + p.key); }
      return out({ ok: true });
    }
    if (p.action !== 'book') return out({ ok: false, error: 'action' });

    const body = {
      summary: String(p.title).slice(0, 100),
      description: String(p.description || ''),
      start: { dateTime: new Date(p.start).toISOString() },
      end: { dateTime: new Date(p.end).toISOString() },
      reminders: { useDefault: false, overrides: [{ method: 'popup', minutes: 10 }] },
    };
    if (GUESTS) body.attendees = GUESTS.split(',').map(function (m) { return { email: m.trim() }; });

    // 日時の変更：同じ予定の時刻を直す（Meet の URL はそのまま）
    if (old) {
      try {
        const ev = Calendar.Events.patch(body, CALENDAR_ID, old, { conferenceDataVersion: 1 });
        if (ev.status !== 'cancelled' && ev.hangoutLink) return out({ ok: true, meetUrl: ev.hangoutLink });
      } catch (err) {}
    }
    body.conferenceData = { createRequest: { requestId: p.key + '-' + Date.now(), conferenceSolutionKey: { type: 'hangoutsMeet' } } };
    const ev = Calendar.Events.insert(body, CALENDAR_ID, { conferenceDataVersion: 1 });
    props.setProperty('ev:' + p.key, ev.id);
    return out({ ok: true, meetUrl: ev.hangoutLink || null });
  } catch (err) {
    return out({ ok: false, error: String(err).slice(0, 40) });
  } finally {
    lock.releaseLock();
  }
}

// 担当者の予定が入っている時間帯だけを返す（件名・中身は返さない）
function busy(timeMin, timeMax) {
  const ids = BUSY_CALENDARS.split(',').map(function (m) { return m.trim(); }).filter(String);
  if (ids.length === 0) return { ok: true, configured: false, busy: [] };
  const r = Calendar.Freebusy.query({
    timeMin: new Date(timeMin).toISOString(), timeMax: new Date(timeMax).toISOString(),
    timeZone: 'Asia/Tokyo', items: ids.map(function (id) { return { id: id }; }),
  });
  const list = [];
  for (let i = 0; i < ids.length; i++) {
    const c = (r.calendars || {})[ids[i]] || {};
    if (c.errors && c.errors.length) return { ok: false, configured: true, error: 'calendar_' + c.errors[0].reason };
    (c.busy || []).forEach(function (b) { list.push({ start: b.start, end: b.end }); });
  }
  return { ok: true, configured: true, busy: list };
}

function out(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
```

## 確認


テスト送信で届いたリンクから予約すると、カレンダーに「【テスト】」付きの予定が入ります（CRM には記録されません）。これで連携を確認できます。


## 担当者（西島さん）の空き時間だけを出す設定（P2-DM-15・社長 約 5 分）

1. 西島さんに、Google カレンダーの「設定」→ 自分のカレンダー →「特定のユーザーまたはグループと共有する」で、
   Apps Script を動かしている社長の Google アカウントを追加してもらう（権限は「予定の表示（時間枠のみ、詳細は非表示）」で十分）。
   同じ会社（iegao.co.jp）の Google Workspace なら、最初から社内に空き時間が公開されていることが多く、この手順は不要な場合があります
2. 下の「コードを書き換えたとき」の手順で、最新のコードに貼り替える（`SECRET`・`CALENDAR_ID`・`GUESTS` は今の値のまま）
3. `BUSY_CALENDARS` に西島さんの Google アカウントのメールアドレスを入れて保存 →「デプロイを管理」→ 新バージョン
4. CRM の「DM配信」画面の「専用ページの予約カレンダー」に **連携中** と出れば完了
   - 「確認できません（calendar_notFound）」：西島さんのカレンダーを社長のアカウントから見られません。1 の共有をしてもらってください
   - 「未設定」：`BUSY_CALENDARS` が空か、古いコードのままです

西島さんが一人で面談する運用なら、同じ画面の「1枠に受ける人数」を 1 にしてください（2 のままだと、同じ時間に CRM の予約が 2 件入ることがあります）。
`GUESTS` にも西島さんを入れておくと、CRM の予約が西島さんのカレンダーに入り、その時間も自動で埋まった扱いになります。

## コードを書き換えたとき（Meet 対応への切り替えなど）

1. Apps Script のコードを全部消して上の「コード」を貼り付け、`SECRET`（今の合言葉のまま）と `CALENDAR_ID`・`GUESTS`・`BUSY_CALENDARS` を入れて保存
2. 左の「サービス」の ＋ から「Google Calendar API」を追加
3. 「デプロイ」→「デプロイを管理」→ 鉛筆マーク → バージョン「**新バージョン**」→「デプロイ」（承認を求められたら許可）
   - この方法なら URL は変わらないので、Cloudflare の設定はそのままで大丈夫です
