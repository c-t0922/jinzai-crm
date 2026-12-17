"use server";
import { after } from "next/server";
import { headers } from "next/headers";
import { z } from "zod";
import { createSupabaseAnon } from "@/lib/supabase/anon";
import { DM_MEETING_MINUTES, overlapsBusy } from "@/lib/dm-booking";
import { CAREER_TIMING_LABEL, replyUrls } from "@/lib/dm-email";
import { buildMeetEmail, buildMeetSms } from "@/lib/dm-meet";
import { getStaffBusy } from "@/server/domain/dm/staff-busy";
import { getCalendarSync } from "@/server/integrations/calendar";
import { getMailProvider } from "@/server/integrations/mail";
import { getSmsProvider } from "@/server/integrations/sms";

const token = z.string().regex(/^[A-Za-z0-9_-]{10,40}$/);

/** テスト送信のリンクか（テストでは予約・反応を記録せず、完了表示だけ返す）。本番の宛先なら呼ばない（往復を減らす） */
async function isTest(t: string) {
  const { data } = await createSupabaseAnon().rpc("dm_is_test_token", { p_token: t });
  return data === true;
}

/** カレンダーの予定を見分けるキー（トークンそのものは外に出さない） */
async function calendarKey(t: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`dm-booking:${t}`));
  return Array.from(new Uint8Array(d).slice(0, 12), (b) => b.toString(16).padStart(2, "0")).join("");
}

const EVENT_MINUTES = DM_MEETING_MINUTES;

type MeetTarget = {
  test: boolean; channel: "sms" | "email" | null; phone: string | null; email: string | null; deviceKey: string | null;
  lastName: string | null; slot: string; senderName: string | null; senderEmail: string | null;
};

/** Meet の URL を、DM を送ったのと同じ経路（SMS の端末・メール）でご本人に送る。同じ予約には 2 回送らない（DB で確認） */
async function sendMeetUrl(t: string, meetUrl: string, slot: string, origin: string) {
  const { data, error } = await createSupabaseAnon().rpc("dm_meet_target", { p_token: t, p_meet_url: meetUrl, p_slot: slot });
  if (error) { console.error("[dm-meet] target failed", error.code); return; }
  const m = data as MeetTarget | null;
  if (!m) return;
  const notice = { lastName: m.lastName, slot: m.slot, meetUrl, senderName: m.senderName ?? "", test: m.test };
  if (m.channel === "sms" && m.phone) {
    const sms = getSmsProvider();
    const device = sms?.devices().find((d) => d.key === m.deviceKey) ?? sms?.devices()[0];
    if (!sms || !device) { console.error("[dm-meet] no sms device"); return; }
    const r = await sms.send(device.key, m.phone, buildMeetSms(notice));
    if (!r.ok) console.error("[dm-meet] sms failed", r.errorCode);
  } else if (m.channel === "email" && m.email && m.senderEmail) {
    const mail = getMailProvider();
    if (!mail) { console.error("[dm-meet] no mail provider"); return; }
    const r = await mail.send({ name: m.senderName ?? "", email: m.senderEmail }, { to: m.email, ...buildMeetEmail(notice), unsubscribeUrl: replyUrls(origin, t).oneClick });
    if (!r.ok) console.error("[dm-meet] mail failed", r.errorCode);
  }
}

async function siteOrigin() {
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
}

/**
 * 予約を社内の Google カレンダー（Meet 付き）に入れ、Meet の URL をご本人に送る。
 * 応答を返したあとで実行する（失敗しても予約は成立している）。
 */
function syncBooking(t: string, slot: string, origin: string, test = false) {
  const cal = getCalendarSync();
  if (!cal) return;
  after(async () => {
    const { data } = await createSupabaseAnon().rpc("dm_reply_view", { p_token: t });
    const v = (data ?? {}) as { lastName?: string | null; careerTiming?: string | null; variant?: number | null };
    const start = new Date(slot);
    const timing = v.careerTiming ? CAREER_TIMING_LABEL[v.careerTiming] : null;
    const r = await cal.book({
      key: await calendarKey(t),
      title: `${test ? "【テスト】" : ""}DM予約の面談：${v.lastName ? `${v.lastName}様` : "お客様"}`,
      start: start.toISOString(),
      end: new Date(start.getTime() + EVENT_MINUTES * 60_000).toISOString(),
      description: [
        test ? "DM のテスト送信のリンクからの予約です（CRM には記録されていません）。" : "DMの専用ページからご予約いただいた方です。",
        // どの専用ページから予約したか（P2-DM-22。A・B の定型文ごとに専用ページが決まっている）
        v.variant === 1 || v.variant === 2 ? `予約したページ：LP${v.variant === 1 ? "①（特別オファー型）" : "②（問いかけ型）"}` : null,
        timing ? `転職の時期：${timing}` : null,
        "Google Meet の URL はご本人に自動で送っています。電話番号・ご本人のメモは CRM の架電センター（予約時刻から表示）で確認してください。",
      ].filter(Boolean).join("\n"),
    });
    if (r.meetUrl) await sendMeetUrl(t, r.meetUrl, start.toISOString(), origin);
  });
}

function cancelBooking(t: string) {
  const cal = getCalendarSync();
  if (!cal) return;
  after(async () => { await cal.cancel(await calendarKey(t)); });
}

const schema = z.object({
  token,
  response: z.enum(["call_wanted", "not_interested", "opt_out"]),
  preferred: z.enum(["weekday_day", "weekday_evening", "weekend", "anytime"]).nullable(),
});

/** 本人の反応を記録（未ログイン）。トークンが正しい場合のみ記録される。予約していた場合は予約を取り消す */
export async function submitReply(input: z.input<typeof schema>): Promise<{ ok: boolean }> {
  const p = schema.safeParse(input);
  if (!p.success) return { ok: false };
  const { data, error } = await createSupabaseAnon().rpc("dm_reply_submit", {
    p_token: p.data.token, p_response: p.data.response, p_preferred: p.data.preferred, p_source: "link",
  });
  if (error) {
    console.error("[dm-reply] failed", error.code);
    return { ok: false };
  }
  if (data === true) {
    cancelBooking(p.data.token);
    return { ok: true };
  }
  if (await isTest(p.data.token)) {
    cancelBooking(p.data.token);
    return { ok: true };
  }
  return { ok: false };
}

/** リンクの先読み・プレビュー・セキュリティ検査などの自動アクセス（人の表示として数えない） */
const BOT_UA = /bot|crawl|spider|preview|facebookexternalhit|slack|twitter|whatsapp|line\/|discord|skype|telegram|headless|python|curl|wget|go-http|java\/|okhttp|scanner|proofpoint|mimecast|barracuda/i;

const lpEvent = z.enum(["view", "cta_click", "diagnosis_start", "diagnosis_done", "form_start", "form_submit"]);

/**
 * 専用ページでの行動を記録する（P1-SCOUT-04）。表示はページが画面に出て少し経ってから（JavaScript）記録し、
 * リンクの先読みでは記録しない。自動アクセスらしいもの（UA・送信直後）は別扱いにして数えない。
 */
export async function trackLp(input: { token: string; event: z.input<typeof lpEvent> }): Promise<void> {
  const t = token.safeParse(input.token);
  const e = lpEvent.safeParse(input.event);
  if (!t.success || !e.success) return;
  const ua = (await headers()).get("user-agent") ?? "";
  const { error } = await createSupabaseAnon().rpc("lp_track", { p_token: t.data, p_event: e.data, p_bot: !ua || BOT_UA.test(ua) });
  if (error) console.error("[lp-track] failed", error.code);
}

/** 専用ページが画面に表示された（＝開封）。旧版の画面からの呼び出し用 */
export async function markOpened(input: string): Promise<void> {
  await trackLp({ token: input, event: "view" });
}

const bookSchema = z.object({
  token,
  slot: z.iso.datetime({ offset: true }),
  timing: z.enum(["asap", "within_3m", "if_good", "info_only"]).nullable(),
  note: z.string().trim().max(300),
});

export type BookResult = { ok: true; slot: string } | { ok: false; reason: "full" | "expired" | "invalid" | "error" };

/**
 * 担当者（西島さん）の予定と重なる時間か。画面で除いていても、ページを開いたあとに予定が入ることがあるため、
 * 予約の直前にサーバー側で最新の空き状況（キャッシュを使わない）を確認する。確認できないときは予約を止めない。
 */
async function staffBusyAt(slot: string) {
  const end = new Date(Date.parse(slot) + EVENT_MINUTES * 60_000).toISOString();
  const r = await getStaffBusy(slot, end, { fresh: true });
  return r.ok && overlapsBusy(slot, r.busy);
}

/** カレンダーから面談の日時を予約する。担当者の予定はここで、満席・期限切れは DB 側で確認する */
export async function bookSlot(input: z.input<typeof bookSchema>): Promise<BookResult> {
  const p = bookSchema.safeParse(input);
  if (!p.success) return { ok: false, reason: "invalid" };
  if (await staffBusyAt(p.data.slot)) return { ok: false, reason: "full" };
  const { data, error } = await createSupabaseAnon().rpc("dm_book", {
    p_token: p.data.token, p_slot: p.data.slot, p_timing: p.data.timing, p_note: p.data.note || null,
  });
  if (error) {
    console.error("[dm-book] failed", error.code);
    return { ok: false, reason: "error" };
  }
  const r = data as { ok: boolean; slot?: string; reason?: "full" | "expired" | "invalid" };
  if (r.ok) {
    const slot = r.slot ?? p.data.slot;
    syncBooking(p.data.token, slot, await siteOrigin());
    return { ok: true, slot };
  }
  // テスト送信のリンク：CRM には記録しないが、カレンダー連携の確認のため【テスト】の予定は入れる
  if (r.reason === "invalid" && (await isTest(p.data.token))) {
    syncBooking(p.data.token, p.data.slot, await siteOrigin(), true);
    return { ok: true, slot: p.data.slot };
  }
  return { ok: false, reason: r.reason ?? "invalid" };
}
