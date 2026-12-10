/**
 * P2-KPI-01 KPI のスプレッドシート書き出し（docs/19_kpi_spreadsheet.md）。
 * スプレッドシートに貼る Apps Script のコードを作る。CRM から受け取るのは日ごとの集計値だけ（個人情報なし）。
 */

export const KPI_SHEET_KEY_RE = /^[A-Za-z0-9_-]{32,64}$/;
/** 1 回で取れる最大日数（DB 側の kpi_sheet_daily と同じ） */
export const KPI_SHEET_MAX_DAYS = 92;

/** スプレッドシートの列（左から）。key は CRM が返す項目名 */
export const KPI_SHEET_COLUMNS: { key: string; label: string }[] = [
  { key: "calls", label: "架電数" },
  { key: "uniqueContacts", label: "架電した人数" },
  { key: "connects", label: "接続数" },
  { key: "appointments", label: "アポ獲得数" },
  { key: "talkMinutes", label: "通話時間（分）" },
  { key: "apptScheduled", label: "面談予定" },
  { key: "apptDone", label: "面談実施" },
  { key: "interviews", label: "キャリア面談記録" },
  { key: "dmSent", label: "DM送信" },
  { key: "dmOpened", label: "DM開封" },
  { key: "dmPositive", label: "DM反応（電話希望・予約・返信）" },
  { key: "dmOptOut", label: "DM配信停止" },
  { key: "smsReceived", label: "SMS受信" },
  { key: "offersAccepted", label: "内定承諾" },
  { key: "revenueConfirmed", label: "売上確定（円）" },
];

/** スプレッドシートに貼るコード。URL と合言葉を埋め込む（合言葉は発行した直後の 1 回だけ表示される） */
export function kpiSheetScript(endpoint: string, key: string) {
  const cols = KPI_SHEET_COLUMNS.map((c) => `  ['${c.key}', '${c.label}'],`).join("\n");
  return `// 人材CRM：KPI（集計値のみ・個人情報なし）を毎晩このスプレッドシートに書き出す（docs/19_kpi_spreadsheet.md）
// 初回だけ、上の関数の選択で「setup」を選んで ▶実行 を押してください（毎晩 1 時台に自動で更新されるようになります）。
const CRM_URL = '${endpoint}';
const KEY = '${key}';            // CRM の「KPIのスプレッドシート出力」で発行した合言葉。人に見せない
const REFRESH_DAYS = 7;          // 毎晩、直近この日数を取り直す（後から入力された架電結果・面談も反映するため）
const SHEET_DAILY = '日次KPI';
const SHEET_MONTH = '今月の進捗';
const TZ = 'Asia/Tokyo';
const COLUMNS = [
${cols}
];

// 初回だけ実行：毎晩の自動更新を登録し、直近 90 日分を書き出す
function setup() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'nightly') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('nightly').timeBased().everyDays(1).atHour(1).inTimezone(TZ).create();
  exportDays(90);
}

// 毎晩自動で動く（手動で ▶実行 しても同じ）
function nightly() {
  exportDays(REFRESH_DAYS);
}

function exportDays(n) {
  const to = ymd(-1);
  const from = ymd(-n);
  const res = UrlFetchApp.fetch(CRM_URL, {
    method: 'post',
    contentType: 'application/json',
    payload: JSON.stringify({ key: KEY, from: from, to: to }),
    muteHttpExceptions: true,
  });
  const j = JSON.parse(res.getContentText() || '{}');
  if (!j.ok) throw new Error('CRM から取得できませんでした（' + (j.error || res.getResponseCode()) + '）。合言葉が古い場合は CRM で発行し直して、このコードを貼り替えてください');
  writeDaily(j.days);
  writeMonth(j.month, j.snapshot);
}

function writeDaily(days) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(SHEET_DAILY) || ss.insertSheet(SHEET_DAILY, 0);
  const header = ['日付', '曜日'].concat(COLUMNS.map(function (c) { return c[1]; }), ['接続率', 'アポ率（接続→アポ）', '更新日時']);
  sh.getRange(1, 1, 1, header.length).setValues([header]).setFontWeight('bold').setBackground('#eef2f7');
  sh.setFrozenRows(1);
  sh.setFrozenColumns(2);

  // 既にある日付の行は上書き、無い日付は追加（同じ日を何度書き出しても 1 行のまま）
  const last = sh.getLastRow();
  const existing = {};
  if (last > 1) {
    sh.getRange(2, 1, last - 1, 1).getDisplayValues().forEach(function (r, i) { existing[r[0]] = i + 2; });
  }
  const now = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd HH:mm');
  const wd = ['日', '月', '火', '水', '木', '金', '土'];
  days.forEach(function (d) {
    const dt = new Date(d.date + 'T00:00:00+09:00');
    const row = ["'" + d.date, wd[Number(Utilities.formatDate(dt, TZ, 'u')) % 7]]
      .concat(COLUMNS.map(function (c) { return Number(d[c[0]] || 0); }))
      .concat([rate(d.connects, d.calls), rate(d.appointments, d.connects), now]);
    const at = existing[d.date] || sh.getLastRow() + 1;
    sh.getRange(at, 1, 1, row.length).setValues([row]);
    existing[d.date] = at;
  });
  const rows = sh.getLastRow() - 1;
  if (rows > 1) sh.getRange(2, 1, rows, header.length).sort({ column: 1, ascending: false });
  if (rows > 0) {
    sh.getRange(2, 3, rows, COLUMNS.length).setNumberFormat('#,##0');
    sh.getRange(2, 3 + COLUMNS.length, rows, 2).setNumberFormat('0.0%').setHorizontalAlignment('right');
  }
}

// 今月の累計・目標・達成率と、書き出した時点の架電できる残り件数
function writeMonth(m, s) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sh = ss.getSheetByName(SHEET_MONTH) || ss.insertSheet(SHEET_MONTH, 1);
  sh.clear();
  const g = m.goals || {};
  const rows = [
    ['今月の進捗（' + m.period + '・組織全体）', '', '', ''],
    ['項目', '実績', '目標', '達成率'],
    ['架電数', m.calls, goal(g.calls), rate(m.calls, g.calls)],
    ['接続数', m.connects, goal(g.connects), rate(m.connects, g.connects)],
    ['アポ獲得数', m.appointments, goal(g.appointments), rate(m.appointments, g.appointments)],
    ['売上確定（円）', m.revenue, goal(g.revenue), rate(m.revenue, g.revenue)],
    ['', '', '', ''],
    ['架電できる残り件数', s.callable, '', ''],
    ['うち未架電', s.untouchedCallable, '', ''],
    ['', '', '', ''],
    ['更新日時', Utilities.formatDate(new Date(s.at), TZ, 'yyyy-MM-dd HH:mm'), '', ''],
  ];
  sh.getRange(1, 1, rows.length, 4).setValues(rows);
  sh.getRange(1, 1).setFontWeight('bold').setFontSize(12);
  sh.getRange(2, 1, 1, 4).setFontWeight('bold').setBackground('#eef2f7');
  sh.getRange(3, 2, 7, 2).setNumberFormat('#,##0');
  sh.getRange(3, 4, 4, 1).setNumberFormat('0.0%').setHorizontalAlignment('right');
  sh.autoResizeColumn(1);
}

// 分母が 0・目標が未設定のときは「—（未計測）」（0% と出さない）
function rate(num, den) {
  return den ? Number(num || 0) / Number(den) : '—';
}
function goal(v) {
  return v == null ? '未設定' : Number(v);
}
function ymd(offsetDays) {
  const today = Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
  const d = new Date(today + 'T00:00:00+09:00');
  d.setTime(d.getTime() + offsetDays * 86400000);
  return Utilities.formatDate(d, TZ, 'yyyy-MM-dd');
}
`;
}
