/** 予約した方に送る Google Meet の案内（P2-DM-08）。純粋関数（単体テスト対象） */

const WD = ["日", "月", "火", "水", "木", "金", "土"];

/** 12月3日（水）14:00 の形（日本時間） */
export function fmtSlotJst(iso: string) {
  const d = new Date(new Date(iso).getTime() + 9 * 3600_000);
  return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日（${WD[d.getUTCDay()]}）${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}`;
}

type MeetNotice = { lastName: string | null; slot: string; meetUrl: string; senderName: string; test?: boolean };

export function buildMeetSms(n: MeetNotice) {
  return [
    `${n.test ? "【テスト】" : ""}${(n.lastName ?? "").trim() || "お客"}様`,
    `ご予約ありがとうございます。${fmtSlotJst(n.slot)}からのオンライン面談は、こちらのURLからご参加ください（Google Meet）`,
    n.meetUrl,
    n.senderName.trim(),
  ].join("\n");
}

function escapeHtml(v: string) {
  return v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function buildMeetEmail(n: MeetNotice) {
  const name = `${(n.lastName ?? "").trim() || "お客"}様`;
  const when = fmtSlotJst(n.slot);
  const subject = `${n.test ? "【テスト】" : ""}【ご予約確認】${when} オンライン面談のURL`;
  const text = [
    name,
    "",
    "ご予約ありがとうございます。",
    `${when}からのオンライン面談は、下のURLからご参加ください（Google Meet・30分ほど）。`,
    "スマートフォンの場合は Google Meet アプリ、パソコンの場合はブラウザで開けます。",
    "",
    n.meetUrl,
    "",
    n.senderName.trim(),
  ].join("\n");
  const html = `<!doctype html><html lang="ja"><body style="margin:0;padding:24px;background:#f8fafc;font-family:sans-serif;color:#0f172a">
<div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:10px;padding:24px;font-size:15px;line-height:1.8">
<p style="margin:0 0 12px">${escapeHtml(name)}</p>
<p style="margin:0 0 12px">ご予約ありがとうございます。<br><strong>${escapeHtml(when)}</strong>からのオンライン面談は、下のボタンからご参加ください（Google Meet・30分ほど）。</p>
<p style="margin:24px 0;text-align:center"><a href="${escapeHtml(n.meetUrl)}" style="display:inline-block;background:#0c1733;color:#ffffff;text-decoration:none;padding:14px 28px;border-radius:8px;font-weight:bold">Google Meet に参加する</a></p>
<p style="margin:0;font-size:13px;color:#475569;word-break:break-all">${escapeHtml(n.meetUrl)}</p>
<p style="margin:16px 0 0;font-size:13px;color:#64748b">${escapeHtml(n.senderName.trim())}</p>
</div></body></html>`;
  return { subject, text, html };
}
