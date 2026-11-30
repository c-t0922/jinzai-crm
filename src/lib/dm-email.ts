/** DM メールの本文組み立て（特定電子メール法の表示事項を必ず付ける）。純粋関数（単体テスト対象） */

export type DmSender = { name: string; email: string; address: string; contact: string };

export const PLACEHOLDER_LAST_NAME = "{姓}";

export function senderReady(s: Partial<DmSender> | null | undefined): s is DmSender {
  return !!(s?.name?.trim() && s.email?.trim() && s.address?.trim() && s.contact?.trim());
}

function escapeHtml(v: string) {
  return v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function personalize(template: string, lastName: string | null | undefined) {
  return template.split(PLACEHOLDER_LAST_NAME).join((lastName ?? "").trim() || "お客");
}

export function replyUrls(origin: string, token: string) {
  const base = `${origin.replace(/\/$/, "")}/r/${encodeURIComponent(token)}`;
  return { reply: base, stop: `${base}?a=stop`, oneClick: `${base}/unsubscribe` };
}

export function buildDmEmail(input: { subject: string; body: string; lastName: string | null; sender: DmSender; origin: string; token: string }) {
  const { sender } = input;
  const urls = replyUrls(input.origin, input.token);
  const body = personalize(input.body, input.lastName).trim();
  const subject = personalize(input.subject, input.lastName).replace(/[\r\n]+/g, " ").trim();
  const footer = [
    `送信者：${sender.name}`,
    `住所：${sender.address}`,
    `お問い合わせ：${sender.contact}`,
    `本メールは、${sender.name}へお問い合わせいただいた方にお送りしています。`,
  ];
  const text = [
    body,
    "",
    "――――――――――――――――",
    "▼ あなた専用のご案内ページ（ご都合のよい日時を選べます）",
    urls.reply,
    "",
    "▼ 今後このようなメールが不要な方はこちら（配信停止）",
    urls.stop,
    "――――――――――――――――",
    ...footer,
  ].join("\n");
  const p = (s: string) => escapeHtml(s).replace(/\n/g, "<br>");
  const html = `<!doctype html><html lang="ja"><body style="margin:0;padding:24px;background:#f8fafc;font-family:sans-serif;color:#0f172a">
<div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e9dcc3;border-radius:10px;overflow:hidden">
<div style="background:#0c1733;padding:22px 24px;text-align:center"><div style="color:#b8955a;font-size:11px;letter-spacing:6px">PRIVATE INVITATION</div><div style="color:#ffffff;font-size:20px;margin-top:8px;font-family:serif">${escapeHtml(personalize(PLACEHOLDER_LAST_NAME, input.lastName))} 様へ　特別なご招待</div></div>
<div style="padding:24px;font-size:15px;line-height:1.8">
<p style="margin:0 0 20px">${p(body)}</p>
<p style="margin:24px 0;text-align:center"><a href="${escapeHtml(urls.reply)}" style="display:inline-block;background:#0c1733;color:#ffffff;text-decoration:none;padding:14px 28px;border-radius:8px;border:1px solid #b8955a;font-weight:bold">専用ページ（招待状）を開く</a></p>
<p style="margin:0;font-size:12px;color:#64748b">ボタンの先は、${escapeHtml(personalize(PLACEHOLDER_LAST_NAME, input.lastName))}様専用のページです。ご都合のよい日時を選んでご予約いただけます。</p>
<hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0">
<p style="margin:0;font-size:12px;color:#64748b">${footer.map(escapeHtml).join("<br>")}<br>今後このようなメールが不要な方は<a href="${escapeHtml(urls.stop)}" style="color:#475569">こちらから配信停止</a>できます。</p>
</div></div></body></html>`;
  return { subject, text, html, unsubscribeUrl: urls.oneClick };
}

export const PREFERRED_TIME_LABEL: Record<string, string> = {
  weekday_day: "平日の日中（10〜17時）",
  weekday_evening: "平日の夕方（17〜20時）",
  weekend: "土日",
  anytime: "いつでもよい",
};

/** 本文に宛名（姓）が入っているか。スカウト風の DM では必ず宛名を入れる */
export function hasNamePlaceholder(text: string) {
  return text.includes(PLACEHOLDER_LAST_NAME);
}

export const CAREER_TIMING_LABEL: Record<string, string> = {
  asap: "すぐにでも",
  within_3m: "3か月以内",
  if_good: "良いところがあれば",
  info_only: "まずは情報収集",
};

export const DM_RESPONSE_LABEL: Record<string, string> = {
  call_wanted: "電話希望・予約",
  opened: "専用ページを見た（未予約）",
  replied: "返信あり（要確認）",
  not_interested: "今は不要",
  opt_out: "配信停止",
  no_response: "未反応（送信済み）",
  none: "DM未送信",
};
