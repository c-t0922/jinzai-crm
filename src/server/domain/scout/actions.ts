"use server";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { createSupabaseServer } from "@/lib/supabase/server";
import { authorize, AppError } from "@/server/auth/session";
import { getSmsProvider } from "@/server/integrations/sms";
import { buildScoutSms, jstNow, scoutSettingsSchema, targetingSchema, targetingToFilter, toMinutes, normalizeScoutSettings, type ScoutSettings, type Targeting } from "@/lib/scout";
import { runScoutTick } from "./job";

type R<T> = { ok: true; data: T } | { ok: false; error: string };

function fail(e: unknown): { ok: false; error: string } {
  if (e instanceof AppError) return { ok: false, error: e.message };
  if (e instanceof z.ZodError) return { ok: false, error: e.issues[0]?.message && /[ぁ-ん]/.test(e.issues[0].message) ? e.issues[0].message : "入力内容を確認してください" };
  const m = e instanceof Error ? e.message : String(e);
  if (m.includes("FORBIDDEN")) return { ok: false, error: "権限がありません（この操作はシステム管理者だけができます）" };
  if (m.includes("VALIDATION")) return { ok: false, error: "入力内容を確認してください" };
  console.error("[scout] action failed", m.slice(0, 160));
  return { ok: false, error: "処理に失敗しました" };
}

async function siteOrigin() {
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
}

function refresh() {
  revalidatePath("/sms");
  revalidatePath("/today");
}

/**
 * 自動配信の設定を保存（システム管理者だけ。DB 側でも確認し、変更前後を操作ログに残す）。
 * 抽出条件は架電リストと同じ形式に変換して保存する。専用ページの URL（公開 URL）もここで記録する（ジョブが使う）。
 */
export async function saveScoutSettings(input: ScoutSettings): Promise<R<null>> {
  try {
    await authorize("scout.manage");
    const p = scoutSettingsSchema.parse(input);
    const supabase = await createSupabaseServer();
    const ids = [...p.templates.map((t) => t.id), ...p.voicemail.templates.map((t) => t.id)];
    if (ids.length) {
      const { data } = await supabase.from("sms_templates").select("id").in("id", ids);
      if ((data ?? []).length !== new Set(ids).size) throw new AppError("BAD_TEMPLATE", "削除された文面が選ばれています。選び直してください");
    }
    if (p.templates.length && p.templates.every((t) => t.weight === 0)) throw new AppError("BAD_WEIGHT", "配信割合がすべて 0% です");
    const filter = targetingToFilter(p.targeting ?? targetingSchema.parse({ prefs: [], ageMin: null, ageMax: null, employment: [], income: [], inquiryWithinDays: null, inquiryOlderDays: null }));
    const origin = await siteOrigin();
    const value = { ...p, filter, app_origin: /^https?:\/\/[^/]+$/.test(origin) ? origin : null };
    const { error } = await supabase.rpc("scout_settings_update", { p: value });
    if (error) throw new Error(error.message);
    refresh();
    return { ok: true, data: null };
  } catch (e) {
    return fail(e);
  }
}

const flagSchema = z.object({ flag: z.enum(["enabled", "paused", "emergency_stop"]), value: z.boolean() });

/** 自動配信のオン/オフ・一時停止・緊急停止。止める操作は PM も可、始める・解除は管理者だけ */
export async function setScoutFlag(flag: "enabled" | "paused" | "emergency_stop", value: boolean): Promise<R<null>> {
  try {
    const p = flagSchema.parse({ flag, value });
    const stopSide = (p.flag === "enabled" && !p.value) || (p.flag !== "enabled" && p.value);
    await authorize(stopSide ? "scout.view" : "scout.manage");
    const supabase = await createSupabaseServer();
    const { error } = await supabase.rpc("scout_set_flag", { p_flag: p.flag, p_value: p.value });
    if (error) throw new Error(error.message);
    refresh();
    return { ok: true, data: null };
  } catch (e) {
    return fail(e);
  }
}

/** 抽出条件に今合う人数（未配信・許諾済み・携帯あり・停止/興味なしでない） */
export async function previewScout(targeting: Targeting): Promise<R<{ eligible: number; capped: boolean }>> {
  try {
    await authorize("scout.view");
    const t = targetingSchema.parse(targeting);
    const supabase = await createSupabaseServer();
    const { data, error } = await supabase.rpc("scout_preview", { p_filter: targetingToFilter(t) });
    if (error?.code === "57014") throw new AppError("TIMEOUT", "対象が多く数えきれませんでした。エリアなどで絞ってください");
    if (error) throw new Error(error.message);
    return { ok: true, data: data as { eligible: number; capped: boolean } };
  } catch (e) {
    return fail(e);
  }
}

const testSchema = z.object({
  body: z.string().trim().min(1).max(400),
  to: z.string().trim().min(10).max(20),
  lastName: z.string().trim().min(1).max(20),
});

function toMobileE164(v: string) {
  const d = v.replace(/[^\d+]/g, "");
  const e = d.startsWith("+81") ? d : d.startsWith("0") ? `+81${d.slice(1)}` : d;
  return /^\+81[789]0\d{8}$/.test(e) ? e : null;
}

/**
 * テスト配信：選んだ文面を、自分の携帯（テスト用の番号）に 1 通だけ送る。
 * リンクはテスト用（開封・予約・反応を記録しない、7 日で無効）。お客様のデータには触れない。
 */
export async function sendScoutTest(input: z.input<typeof testSchema>): Promise<R<{ live: boolean; text: string }>> {
  try {
    await authorize("scout.view");
    const p = testSchema.parse(input);
    const phone = toMobileE164(p.to);
    if (!phone) throw new AppError("BAD_PHONE", "携帯電話の番号（070・080・090）を入力してください");
    const provider = getSmsProvider();
    if (!provider) throw new AppError("SMS_NOT_SET", "SMS 送信用の端末（SMS_GATEWAY_ACCOUNTS）が設定されていません");
    const device = provider.devices()[0];
    const supabase = await createSupabaseServer();
    const { data: rules } = await supabase.from("call_rules").select("key, value").in("key", ["scout_settings", "dm_settings"]);
    const s = normalizeScoutSettings(rules?.find((r) => r.key === "scout_settings")?.value);
    if (s.emergency_stop) throw new AppError("STOPPED", "緊急停止中のため送れません");
    const sender = String((rules?.find((r) => r.key === "dm_settings")?.value as { sender_name?: string } | null)?.sender_name ?? "");
    if (!sender.trim()) throw new AppError("SENDER_NOT_SET", "送信者名（DM配信の設定）を先に入れてください");
    const { data: token, error } = await supabase.rpc("dm_test_link_create", { p_last_name: p.lastName, p_channel: "sms", p_dest: phone });
    if (error) throw new Error(error.message);
    const text = buildScoutSms({ body: p.body, lastName: p.lastName, fullName: p.lastName, origin: await siteOrigin(), token: token as string, serviceName: s.service_name, senderName: sender });
    const r = await provider.send(device.key, phone, `【テスト】${text}`);
    if (!r.ok) throw new AppError("SEND_FAILED", `送信できませんでした（${r.errorCode}）。端末のアプリが起動しているか確認してください`);
    return { ok: true, data: { live: provider.live, text } };
  } catch (e) {
    return fail(e);
  }
}

/**
 * テストモード専用（実際には送らない環境だけ）：配信時間内として自動配信を早送りで動かす。
 * 本番の端末が設定された環境では使えない（誤送信防止）。開発・画面確認・動作テスト用。
 */
export async function fastForwardScout(minutesAfterStart: number): Promise<R<{ action: string; sent?: number; failed?: number; reason?: string | null }>> {
  try {
    await authorize("scout.manage");
    const provider = getSmsProvider();
    if (!provider || provider.live) throw new AppError("LIVE", "本番の送信設定がある環境では使えません（テストモード専用）");
    const supabase = await createSupabaseServer();
    const { data: rule } = await supabase.from("call_rules").select("value").eq("key", "scout_settings").maybeSingle();
    const s = normalizeScoutSettings(rule?.value);
    const m = z.number().int().min(-15).max(24 * 60).parse(minutesAfterStart);
    const { date } = jstNow();
    const t = toMinutes(s.start) + m;
    const now = new Date(`${date}T${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}:00+09:00`);
    const r = await runScoutTick(await siteOrigin(), now);
    refresh();
    return { ok: true, data: { action: r.action, sent: r.sent, failed: r.failed, reason: r.reason } };
  } catch (e) {
    return fail(e);
  }
}

/** 返信の自動分類を人が確認・修正する（P1-SCOUT-07）。架電する人・管理者・PM。DB 側でも権限と閲覧範囲を確認する */
export async function reviewScoutReply(contactId: string, interest: "interview_wanted" | "diagnosis_wanted" | "callback" | "not_interested" | "none"): Promise<R<null>> {
  try {
    await authorize("callcenter.use");
    const id = z.uuid().parse(contactId);
    const v = z.enum(["interview_wanted", "diagnosis_wanted", "callback", "not_interested", "none"]).parse(interest);
    const supabase = await createSupabaseServer();
    const { error } = await supabase.rpc("scout_reply_review", { p_contact: id, p_interest: v });
    if (error) throw new Error(error.message);
    revalidatePath("/today");
    return { ok: true, data: null };
  } catch (e) {
    return fail(e);
  }
}
