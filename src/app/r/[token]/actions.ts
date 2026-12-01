"use server";
import { z } from "zod";
import { createSupabaseAnon } from "@/lib/supabase/anon";

const token = z.string().regex(/^[A-Za-z0-9_-]{20,40}$/);

/** テスト送信のリンクか（テストでは予約・反応を記録せず、完了表示だけ返す） */
async function isTest(t: string) {
  const { data } = await createSupabaseAnon().rpc("dm_is_test_token", { p_token: t });
  return data === true;
}

const schema = z.object({
  token,
  response: z.enum(["call_wanted", "not_interested", "opt_out"]),
  preferred: z.enum(["weekday_day", "weekday_evening", "weekend", "anytime"]).nullable(),
});

/** 本人の反応を記録（未ログイン）。トークンが正しい場合のみ記録される */
export async function submitReply(input: z.input<typeof schema>): Promise<{ ok: boolean }> {
  const p = schema.safeParse(input);
  if (!p.success) return { ok: false };
  if (await isTest(p.data.token)) return { ok: true };
  const { data, error } = await createSupabaseAnon().rpc("dm_reply_submit", {
    p_token: p.data.token, p_response: p.data.response, p_preferred: p.data.preferred, p_source: "link",
  });
  if (error) {
    console.error("[dm-reply] failed", error.code);
    return { ok: false };
  }
  return { ok: data === true };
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
  if (await isTest(p.data.token)) return { ok: true, slot: p.data.slot };
  const { data, error } = await createSupabaseAnon().rpc("dm_book", {
    p_token: p.data.token, p_slot: p.data.slot, p_timing: p.data.timing, p_note: p.data.note || null,
  });
  if (error) {
    console.error("[dm-book] failed", error.code);
    return { ok: false, reason: "error" };
  }
  const r = data as { ok: boolean; slot?: string; reason?: "full" | "expired" | "invalid" };
  return r.ok ? { ok: true, slot: r.slot ?? p.data.slot } : { ok: false, reason: r.reason ?? "invalid" };
}
