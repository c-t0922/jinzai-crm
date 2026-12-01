"use server";
import { after } from "next/server";
import { z } from "zod";
import { createSupabaseAnon } from "@/lib/supabase/anon";
import { CAREER_TIMING_LABEL } from "@/lib/dm-email";
import { getCalendarSync } from "@/server/integrations/calendar";

const token = z.string().regex(/^[A-Za-z0-9_-]{20,40}$/);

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

const EVENT_MINUTES = 30;

/** 予約を社内の Google カレンダーに入れる（応答を返したあとで実行。失敗しても予約は成立している） */
function syncBooking(t: string, slot: string, test = false) {
  const cal = getCalendarSync();
  if (!cal) return;
  after(async () => {
    const { data } = await createSupabaseAnon().rpc("dm_reply_view", { p_token: t });
    const v = (data ?? {}) as { lastName?: string | null; careerTiming?: string | null };
    const start = new Date(slot);
    const timing = v.careerTiming ? CAREER_TIMING_LABEL[v.careerTiming] : null;
    await cal.book({
      key: await calendarKey(t),
      title: `${test ? "【テスト】" : ""}DM予約のお電話：${v.lastName ? `${v.lastName}様` : "お客様"}`,
      start: start.toISOString(),
      end: new Date(start.getTime() + EVENT_MINUTES * 60_000).toISOString(),
      description: [
        test ? "DM のテスト送信のリンクからの予約です（CRM には記録されていません）。" : "DMの専用ページからご予約いただいた方です。",
        timing ? `転職の時期：${timing}` : null,
        "電話番号・ご本人のメモは CRM の架電センター（予約時刻から表示）で確認してください。",
      ].filter(Boolean).join("\n"),
    });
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

/** 専用ページが画面に表示された（＝開封）。リンクの先読みでは JavaScript が動かないため記録されない */
export async function markOpened(input: string): Promise<void> {
  const p = token.safeParse(input);
  if (!p.success) return;
  const { error } = await createSupabaseAnon().rpc("dm_mark_opened", { p_token: p.data });
  if (error) console.error("[dm-open] failed", error.code);
}

const bookSchema = z.object({
  token,
  slot: z.iso.datetime({ offset: true }),
  timing: z.enum(["asap", "within_3m", "if_good", "info_only"]).nullable(),
  note: z.string().trim().max(300),
});

export type BookResult = { ok: true; slot: string } | { ok: false; reason: "full" | "expired" | "invalid" | "error" };

/** カレンダーから電話の日時を予約する。満席・期限切れは DB 側で確認する */
export async function bookSlot(input: z.input<typeof bookSchema>): Promise<BookResult> {
  const p = bookSchema.safeParse(input);
  if (!p.success) return { ok: false, reason: "invalid" };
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
    syncBooking(p.data.token, slot);
    return { ok: true, slot };
  }
  // テスト送信のリンク：CRM には記録しないが、カレンダー連携の確認のため【テスト】の予定は入れる
  if (r.reason === "invalid" && (await isTest(p.data.token))) {
    syncBooking(p.data.token, p.data.slot, true);
    return { ok: true, slot: p.data.slot };
  }
  return { ok: false, reason: r.reason ?? "invalid" };
}
