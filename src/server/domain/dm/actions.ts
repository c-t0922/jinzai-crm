"use server";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { createSupabaseServer } from "@/lib/supabase/server";
import { authorize, AppError } from "@/server/auth/session";
import { ruleSchema, type FilterNode } from "@/lib/filter-schema";
import { buildDmEmail, hasNamePlaceholder, senderReady } from "@/lib/dm-email";
import { getMailProvider } from "@/server/integrations/mail";
import { getSmsProvider } from "@/server/integrations/sms";
import type { DmBooking } from "@/lib/dm-booking";
import { buildDmSms, SMS_BODY_MAX, SMS_HOURS } from "@/lib/dm-sms";

type R<T> = { ok: true; data: T } | { ok: false; error: string };

function fail(e: unknown): { ok: false; error: string } {
  if (e instanceof AppError) return { ok: false, error: e.message };
  if (e instanceof z.ZodError) return { ok: false, error: "入力内容を確認してください" };
  const m = e instanceof Error ? e.message : String(e);
  if (m.includes("FORBIDDEN")) return { ok: false, error: "権限がありません" };
  if (m.includes("SENDER_NOT_SET")) return { ok: false, error: "送信者情報（名称・送信元メール・住所・問い合わせ先）を先に設定してください" };
  if (m.includes("VALIDATION") || m.includes("INVALID_FILTER")) return { ok: false, error: "条件または入力内容を確認してください" };
  console.error("[dm] action failed", m.slice(0, 160));
  return { ok: false, error: "処理に失敗しました" };
}

export type DmPreview = { matched: number; eligible: number; excludedConsent: number; excludedSuppressed: number; excludedNoEmail: number; excludedNoName?: number; excludedOther: number };

const channel = z.enum(["email", "sms"]);
export type DmChannel = z.infer<typeof channel>;

export async function previewDm(filter: FilterNode, ch: DmChannel = "email"): Promise<R<DmPreview>> {
  try {
    await authorize("dm.manage");
    const supabase = await createSupabaseServer();
    const { data, error } = await supabase.rpc("dm_preview", { p_filter: ruleSchema.parse(filter), p_channel: channel.parse(ch) });
    if (error) throw new Error(error.message);
    return { ok: true, data };
  } catch (e) {
    return fail(e);
  }
}

const createSchema = z
  .object({
    channel,
    name: z.string().trim().min(1).max(80),
    subject: z.string().trim().max(120),
    body: z.string().trim().min(1).max(4000),
    limit: z.number().int().min(1).max(10000),
    filter: ruleSchema,
  })
  .refine((v) => (v.channel === "email" ? v.subject.length > 0 : [...v.body].length <= SMS_BODY_MAX))
  // 宛名（姓）は必ず入れる（社長指示 P2-DM-03）
  .refine((v) => hasNamePlaceholder(v.body));

export async function createCampaign(input: z.input<typeof createSchema>): Promise<R<string>> {
  try {
    await authorize("dm.manage");
    const p = createSchema.parse(input);
    const supabase = await createSupabaseServer();
    const { data, error } = await supabase.rpc("dm_campaign_create", { p_name: p.name, p_subject: p.subject, p_body: p.body, p_filter: p.filter, p_limit: p.limit, p_channel: p.channel });
    if (error) throw new Error(error.message);
    revalidatePath("/dm");
    return { ok: true, data: data as string };
  } catch (e) {
    return fail(e);
  }
}

export async function setCampaignStatus(id: string, status: "ready" | "paused" | "done"): Promise<R<null>> {
  try {
    await authorize("dm.manage");
    const supabase = await createSupabaseServer();
    const { error } = await supabase.rpc("dm_campaign_set_status", { p_campaign: z.uuid().parse(id), p_status: z.enum(["ready", "paused", "done"]).parse(status) });
    if (error) throw new Error(error.message);
    revalidatePath(`/dm/${id}`);
    return { ok: true, data: null };
  } catch (e) {
    return fail(e);
  }
}

const settingsSchema = z.object({
  sender_name: z.string().trim().min(1).max(80),
  sender_email: z.union([z.literal(""), z.email().max(200)]),
  sender_address: z.string().trim().min(5).max(200),
  sender_contact: z.string().trim().min(5).max(200),
  daily_limit: z.number().int().min(1).max(5000),
  resend_interval_days: z.number().int().min(0).max(365),
  sms_daily_limit_per_device: z.number().int().min(1).max(500),
  sms_interval_seconds: z.number().int().min(5).max(600),
});
export type DmSettings = z.infer<typeof settingsSchema>;

export async function saveDmSettings(input: DmSettings): Promise<R<null>> {
  try {
    await authorize("dm.manage");
    const p = settingsSchema.parse(input);
    const supabase = await createSupabaseServer();
    const { error } = await supabase.rpc("dm_settings_update", { p });
    if (error) throw new Error(error.message);
    revalidatePath("/dm");
    return { ok: true, data: null };
  } catch (e) {
    return fail(e);
  }
}

async function siteOrigin() {
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
}

const bookingSchema = z.object({
  weekdays: z.array(z.number().int().min(1).max(7)).min(1).max(7),
  start_hour: z.number().int().min(0).max(23),
  end_hour: z.number().int().min(1).max(24),
  slot_minutes: z.union([z.literal(15), z.literal(30), z.literal(60), z.literal(90), z.literal(120)]),
  capacity: z.number().int().min(1).max(50),
  days_ahead: z.number().int().min(1).max(60),
  lead_hours: z.number().int().min(0).max(72),
  valid_days: z.number().int().min(0).max(365),
}).refine((v) => v.end_hour > v.start_hour);

/** 専用ページの予約カレンダーの受付枠 */
export async function saveDmBooking(input: DmBooking): Promise<R<null>> {
  try {
    await authorize("dm.manage");
    const p = bookingSchema.parse(input);
    const supabase = await createSupabaseServer();
    const { error } = await supabase.rpc("dm_booking_update", { p });
    if (error) throw new Error(error.message);
    revalidatePath("/dm");
    return { ok: true, data: null };
  } catch (e) {
    return fail(e);
  }
}

export type BatchResult = { sent: number; failed: number; reason: "daily_limit" | "done" | "paused" | "ready" | null; live: boolean };

/**
 * 1 回の呼び出しで最大 25 通を送る（サーバー関数の制限時間内に収めるため）。画面側が繰り返し呼ぶ。
 * 送信直前に DB 側で許諾・架電禁止・配信停止を再確認し、取り出した行だけ送る（二重送信しない）。
 * 宛先・氏名はログに出さない。
 */
export async function sendBatch(campaignId: string): Promise<R<BatchResult>> {
  try {
    await authorize("dm.manage");
    const id = z.uuid().parse(campaignId);
    const provider = getMailProvider();
    if (!provider) throw new AppError("MAIL_NOT_SET", "メール送信サービスの鍵（BREVO_API_KEY）が設定されていません");
    const supabase = await createSupabaseServer();
    const { data: rule } = await supabase.from("call_rules").select("value").eq("key", "dm_settings").maybeSingle();
    const s = (rule?.value ?? {}) as Partial<DmSettings>;
    const sender = { name: s.sender_name ?? "", email: s.sender_email ?? "", address: s.sender_address ?? "", contact: s.sender_contact ?? "" };
    if (!senderReady(sender)) throw new Error("SENDER_NOT_SET");
    const { data: camp } = await supabase.from("dm_campaigns").select("subject, body").eq("id", id).maybeSingle();
    if (!camp) throw new AppError("NOT_FOUND", "配信が見つかりません");

    const { data: claimed, error } = await supabase.rpc("dm_claim_batch", { p_campaign: id, p_limit: 25 });
    if (error) throw new Error(error.message);
    const { items, reason } = claimed as { items: { id: string; token: string; email: string; lastName: string }[]; reason: BatchResult["reason"] };
    const origin = await siteOrigin();

    const results: { id: string; ok: boolean; provider: string; messageId: string | null; errorCode: string | null }[] = [];
    // 5 通ずつ並行して送る
    for (let i = 0; i < items.length; i += 5) {
      const chunk = items.slice(i, i + 5);
      const out = await Promise.all(
        chunk.map(async (it) => {
          const mail = buildDmEmail({ subject: camp.subject, body: camp.body, lastName: it.lastName, sender, origin, token: it.token });
          const r = await provider.send({ name: sender.name, email: sender.email }, { to: it.email, ...mail });
          return { id: it.id, ok: r.ok, provider: provider.name, messageId: r.ok ? r.messageId : null, errorCode: r.ok ? null : r.errorCode };
        }),
      );
      results.push(...out);
    }
    if (results.length) {
      const { error: recErr } = await supabase.rpc("dm_record_results", { p_results: results });
      if (recErr) throw new Error(recErr.message);
    }
    const sent = results.filter((r) => r.ok).length;
    return { ok: true, data: { sent, failed: results.length - sent, reason, live: provider.live } };
  } catch (e) {
    return fail(e);
  }
}

export type SmsBatchResult = BatchResult & { intervalSeconds: number };

/**
 * SMS：1 回の呼び出しで端末ごとに 1 通ずつ送る。画面側が「送信間隔」秒あけて繰り返し呼ぶ（キャリアの迷惑判定を避けるため）。
 * 端末ごとの 1 日上限・除外条件は DB 側で確認する。番号・本文はログに出さない。
 */
export async function sendSmsBatch(campaignId: string): Promise<R<SmsBatchResult>> {
  try {
    await authorize("dm.manage");
    const id = z.uuid().parse(campaignId);
    const provider = getSmsProvider();
    if (!provider) throw new AppError("SMS_NOT_SET", "SMS 送信用の端末（SMS_GATEWAY_ACCOUNTS）が設定されていません");
    // 開発用（実際には送らない）では時間帯の制限をかけない
    const hour = !provider.live ? SMS_HOURS.start : Number(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Tokyo", hour: "numeric", hourCycle: "h23" }).format(new Date()));
    if (hour < SMS_HOURS.start || hour >= SMS_HOURS.end) throw new AppError("SMS_HOURS", `SMS は ${SMS_HOURS.start}〜${SMS_HOURS.end} 時（日本時間）に送れます`);
    const supabase = await createSupabaseServer();
    const { data: rule } = await supabase.from("call_rules").select("value").eq("key", "dm_settings").maybeSingle();
    const s = (rule?.value ?? {}) as Partial<DmSettings>;
    if (!s.sender_name?.trim() || !s.sender_address?.trim() || !s.sender_contact?.trim()) throw new Error("SENDER_NOT_SET");
    const { data: camp } = await supabase.from("dm_campaigns").select("body, channel").eq("id", id).maybeSingle();
    if (!camp || camp.channel !== "sms") throw new AppError("NOT_FOUND", "配信が見つかりません");

    const devices = provider.devices().map((d) => d.key);
    const { data: claimed, error } = await supabase.rpc("dm_claim_sms_batch", { p_campaign: id, p_devices: devices, p_per_call: 1 });
    if (error) throw new Error(error.message);
    const { items, reason } = claimed as { items: { id: string; token: string; phone: string | null; lastName: string; deviceKey: string }[]; reason: BatchResult["reason"] };
    const origin = await siteOrigin();
    const results = await Promise.all(
      items.map(async (it) => {
        if (!it.phone) return { id: it.id, ok: false, provider: provider.name, messageId: null, errorCode: "no_phone" };
        const text = buildDmSms({ body: camp.body, lastName: it.lastName, senderName: s.sender_name!, origin, token: it.token });
        const r = await provider.send(it.deviceKey, it.phone, text);
        return { id: it.id, ok: r.ok, provider: provider.name, messageId: r.ok ? r.messageId : null, errorCode: r.ok ? null : r.errorCode };
      }),
    );
    if (results.length) {
      const { error: recErr } = await supabase.rpc("dm_record_results", { p_results: results });
      if (recErr) throw new Error(recErr.message);
    }
    const sent = results.filter((r) => r.ok).length;
    return { ok: true, data: { sent, failed: results.length - sent, reason, live: provider.live, intervalSeconds: s.sms_interval_seconds ?? 30 } };
  } catch (e) {
    return fail(e);
  }
}

/**
 * 返信の受け取りを設定：推測できない鍵を作り、ハッシュだけを DB に保存して、各端末のアプリに転送先（Webhook）を登録する。
 * 鍵そのものは端末に登録する URL にだけ含まれ、CRM の DB・ログには残らない。
 */
export async function setupSmsInbound(): Promise<R<{ registered: number; total: number }>> {
  try {
    await authorize("dm.manage");
    const provider = getSmsProvider();
    if (!provider) throw new AppError("SMS_NOT_SET", "SMS 送信用の端末（SMS_GATEWAY_ACCOUNTS）が設定されていません");
    const key = Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64url");
    const hash = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key))).toString("hex");
    const supabase = await createSupabaseServer();
    const { error } = await supabase.rpc("dm_sms_webhook_set", { p_key_hash: hash });
    if (error) throw new Error(error.message);
    const url = `${await siteOrigin()}/api/webhooks/sms?key=${key}`;
    const devices = provider.devices();
    const ok = await Promise.all(devices.map((d) => provider.registerInbound(d.key, url)));
    return { ok: true, data: { registered: ok.filter(Boolean).length, total: devices.length } };
  } catch (e) {
    return fail(e);
  }
}
