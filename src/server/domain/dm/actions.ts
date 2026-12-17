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
import { DM_MAX_TARGETS } from "@/lib/dm-progress";
import { FOLLOWUP_KINDS, type FollowupKind } from "@/lib/dm-followup";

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
    const args = { p_filter: ruleSchema.parse(filter), p_channel: channel.parse(ch) };
    let { data, error } = await supabase.rpc("dm_preview", args);
    // 本番（無料プラン）は、しばらく使っていないとデータの読み込みが遅く 1 回目だけ時間切れになることがある。
    // 1 回目で読み込みが済むので、時間切れのときは 1 回だけやり直す
    if (error?.code === "57014") ({ data, error } = await supabase.rpc("dm_preview", args));
    // 時間切れ（57014）：数えられないだけなので、絞り込みを案内する（配信の作成は別の処理でできる）
    if (error?.code === "57014") throw new AppError("TIMEOUT", "対象が多く、数えきれませんでした。都道府県などで絞ってください");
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
    limit: z.number().int().min(1).max(DM_MAX_TARGETS),
    filter: ruleSchema,
    callerId: z.uuid().nullish(),
  })
  .refine((v) => (v.channel === "email" ? v.subject.length > 0 : [...v.body].length <= SMS_BODY_MAX))
  // 宛名（姓）は必ず入れる（社長指示 P2-DM-03）
  .refine((v) => hasNamePlaceholder(v.body));

export async function createCampaign(input: z.input<typeof createSchema>): Promise<R<string>> {
  try {
    await authorize("dm.manage");
    const p = createSchema.parse(input);
    const supabase = await createSupabaseServer();
    const args = { p_name: p.name, p_subject: p.subject, p_body: p.body, p_filter: p.filter, p_limit: p.limit, p_channel: p.channel };
    let { data, error } = await supabase.rpc("dm_campaign_create", args);
    // 時間切れは丸ごと取り消される（何も作られない）ので、1 回だけやり直す（previewDm と同じ理由）
    if (error?.code === "57014") ({ data, error } = await supabase.rpc("dm_campaign_create", args));
    if (error?.code === "57014") throw new AppError("TIMEOUT", "時間内に作成できませんでした。もう一度押すか、都道府県などで絞ってください");
    if (error) throw new Error(error.message);
    // 専用ページを開いた人・予約した人を架電する担当（P2-DM-06）
    if (p.callerId) {
      const { error: e2 } = await supabase.rpc("dm_campaign_set_caller", { p_campaign: data as string, p_user: p.callerId });
      if (e2) throw new Error(e2.message);
    }
    revalidatePath("/dm");
    return { ok: true, data: data as string };
  } catch (e) {
    return fail(e);
  }
}

// ---------- 追いかけ配信：DM に反応した人へ SMS をまとめて送る（P2-DM-25） ----------
export type FollowupPreview = {
  reacted: number; eligible: number; excludedOptOut: number; excludedNotEligible: number;
  excludedOtherReaction: number; excludedTalked: number; excludedRecent: number;
};
const followupKinds = z.array(z.enum(FOLLOWUP_KINDS)).min(1).max(4).transform((v) => [...new Set(v)]);

export async function previewFollowup(filter: FilterNode, kinds: FollowupKind[], notTalked: boolean): Promise<R<FollowupPreview>> {
  try {
    await authorize("dm.manage");
    const supabase = await createSupabaseServer();
    const { data, error } = await supabase.rpc("dm_followup_preview", { p_filter: ruleSchema.parse(filter), p_kinds: followupKinds.parse(kinds), p_not_talked: z.boolean().parse(notTalked) });
    if (error) throw new Error(error.message);
    return { ok: true, data };
  } catch (e) {
    return fail(e);
  }
}

const followupSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    body: z.string().trim().min(1).max(4000),
    filter: ruleSchema,
    kinds: followupKinds,
    notTalked: z.boolean(),
  })
  .refine((v) => [...v.body].length <= SMS_BODY_MAX)
  .refine((v) => hasNamePlaceholder(v.body));

export async function createFollowup(input: z.input<typeof followupSchema>): Promise<R<string>> {
  try {
    await authorize("dm.manage");
    const p = followupSchema.parse(input);
    const supabase = await createSupabaseServer();
    const { data, error } = await supabase.rpc("dm_followup_create", { p_name: p.name, p_body: p.body, p_filter: p.filter, p_kinds: p.kinds, p_not_talked: p.notTalked });
    if (error) throw new Error(error.message);
    revalidatePath("/dm");
    return { ok: true, data: data as string };
  } catch (e) {
    return fail(e);
  }
}

/** 配信の架電担当を設定・変更する。既に開いた人などもまとめて割り当て、その人数を返す（P2-DM-06） */
export async function setCampaignCaller(id: string, userId: string | null): Promise<R<number>> {
  try {
    await authorize("dm.manage");
    const supabase = await createSupabaseServer();
    const { data, error } = await supabase.rpc("dm_campaign_set_caller", { p_campaign: z.uuid().parse(id), p_user: userId ? z.uuid().parse(userId) : null });
    if (error) throw new Error(error.message);
    revalidatePath(`/dm/${id}`);
    return { ok: true, data: Number(data ?? 0) };
  } catch (e) {
    return fail(e);
  }
}

/** 配信の専用ページのデザイン（1=特別オファー型、2=問いかけ型）を選ぶ（P2-DM-16） */
export async function setCampaignLpVariant(id: string, variant: 1 | 2): Promise<R<null>> {
  try {
    await authorize("dm.manage");
    const supabase = await createSupabaseServer();
    const { error } = await supabase.rpc("dm_campaign_set_lp_variant", { p_campaign: z.uuid().parse(id), p_variant: z.union([z.literal(1), z.literal(2)]).parse(variant) });
    if (error) throw new Error(error.message);
    revalidatePath(`/dm/${id}`);
    return { ok: true, data: null };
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

/** 条件に合う、まだ対象に入っていない人を配信の対象に追加する（配信完了なら配信中に戻す）。追加した人数を返す */
export async function extendCampaign(id: string): Promise<R<number>> {
  try {
    await authorize("dm.manage");
    const supabase = await createSupabaseServer();
    const args = { p_campaign: z.uuid().parse(id) };
    let { data, error } = await supabase.rpc("dm_campaign_extend", args);
    if (error?.code === "57014") ({ data, error } = await supabase.rpc("dm_campaign_extend", args));
    if (error?.code === "57014") throw new AppError("TIMEOUT", "時間内に追加できませんでした。もう一度押してください");
    if (error) throw new Error(error.message);
    revalidatePath(`/dm/${id}`);
    revalidatePath("/dm");
    return { ok: true, data: Number(data ?? 0) };
  } catch (e) {
    return fail(e);
  }
}

/** 送信に失敗した人を未送信に戻す（次の追加配信で再送される）。結果不明・3 回失敗した人は戻さない。戻した人数を返す */
export async function retryFailed(id: string): Promise<R<number>> {
  try {
    await authorize("dm.manage");
    const supabase = await createSupabaseServer();
    const { data, error } = await supabase.rpc("dm_campaign_retry_failed", { p_campaign: z.uuid().parse(id) });
    if (error) throw new Error(error.message);
    revalidatePath(`/dm/${id}`);
    revalidatePath("/dm");
    return { ok: true, data: Number(data ?? 0) };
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

/**
 * 送信を止めた理由。daily_limit＝今日の上限、done＝配信完了、paused＝一時停止中、
 * busy＝未送信の人は別の画面・処理が送信中、failed_left＝未送信は 0 で失敗した人だけ残っている（再送できる）
 */
export type BatchResult = { sent: number; failed: number; reason: "daily_limit" | "done" | "paused" | "ready" | "busy" | "failed_left" | null; live: boolean };

const maxSchema = z.number().int().min(1).max(DM_MAX_TARGETS).nullish();

/**
 * 1 回の呼び出しで最大 25 通を送る（サーバー関数の制限時間内に収めるため）。画面側が繰り返し呼ぶ。
 * 送信直前に DB 側で許諾・架電禁止・配信停止を再確認し、取り出した行だけ送る（二重送信しない）。
 * 宛先・氏名はログに出さない。
 */
export async function sendBatch(campaignId: string, max?: number | null): Promise<R<BatchResult>> {
  try {
    await authorize("dm.manage");
    const id = z.uuid().parse(campaignId);
    // 今回送信する人数の残り（画面で決めた人数を超えて取り出さない）
    const left = maxSchema.parse(max) ?? 25;
    const provider = getMailProvider();
    if (!provider) throw new AppError("MAIL_NOT_SET", "メール送信サービスの鍵（BREVO_API_KEY）が設定されていません");
    const supabase = await createSupabaseServer();
    const { data: rule } = await supabase.from("call_rules").select("value").eq("key", "dm_settings").maybeSingle();
    const s = (rule?.value ?? {}) as Partial<DmSettings>;
    const sender = { name: s.sender_name ?? "", email: s.sender_email ?? "", address: s.sender_address ?? "", contact: s.sender_contact ?? "" };
    if (!senderReady(sender)) throw new Error("SENDER_NOT_SET");
    const { data: camp } = await supabase.from("dm_campaigns").select("subject, body").eq("id", id).maybeSingle();
    if (!camp) throw new AppError("NOT_FOUND", "配信が見つかりません");

    const { data: claimed, error } = await supabase.rpc("dm_claim_batch", { p_campaign: id, p_limit: Math.min(25, left) });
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
export async function sendSmsBatch(campaignId: string, max?: number | null, templateIds?: string[] | null): Promise<R<SmsBatchResult>> {
  try {
    await authorize("dm.manage");
    const id = z.uuid().parse(campaignId);
    // 文面のパターン（定型文。P2-DM-20）。選んだときは DB 側で人数の少ないパターンから順に割り当てる
    const patterns = z.array(z.uuid()).max(10).nullish().parse(templateIds);
    const left = maxSchema.parse(max) ?? null;
    const provider = getSmsProvider();
    if (!provider) throw new AppError("SMS_NOT_SET", "SMS 送信用の端末（SMS_GATEWAY_ACCOUNTS）が設定されていません");
    // 開発用（実際には送らない）では時間帯の制限をかけない
    const hour = !provider.live ? SMS_HOURS.start : Number(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Tokyo", hour: "numeric", hourCycle: "h23" }).format(new Date()));
    if (hour < SMS_HOURS.start || hour >= SMS_HOURS.end) throw new AppError("SMS_HOURS", `SMS は ${SMS_HOURS.start}〜${SMS_HOURS.end} 時（日本時間）に送れます`);
    const supabase = await createSupabaseServer();
    const { data: rule } = await supabase.from("call_rules").select("value").eq("key", "dm_settings").maybeSingle();
    const s = (rule?.value ?? {}) as Partial<DmSettings>;
    if (!s.sender_name?.trim() || !s.sender_address?.trim() || !s.sender_contact?.trim()) throw new Error("SENDER_NOT_SET");
    const { data: camp } = await supabase.from("dm_campaigns").select("body, channel, scout").eq("id", id).maybeSingle();
    if (!camp || camp.channel !== "sms") throw new AppError("NOT_FOUND", "配信が見つかりません");
    // 朝の自動配信（P1-SCOUT-01）は決まった時間帯にジョブだけが送る。手動の一斉送信からは送らない
    if (camp.scout) throw new AppError("SCOUT_AUTO", "朝の自動配信はSMS管理の設定どおり自動で送ります（ここからは送れません）");
    // 緊急停止中は手動の一斉配信も止める（指示書 22 章）
    const { data: stopped } = await supabase.rpc("scout_emergency_stopped");
    if (stopped === true) throw new AppError("STOPPED", "緊急停止中のため送れません（SMS管理で解除できます）");

    const devices = provider.devices().map((d) => d.key);
    const { data: claimed, error } = await supabase.rpc("dm_claim_sms_batch", { p_campaign: id, p_devices: devices, p_per_call: 1, p_max: left, p_templates: patterns?.length ? patterns : null });
    if (error) throw new Error(error.message);
    const { items, reason } = claimed as { items: { id: string; token: string; phone: string | null; lastName: string; deviceKey: string; body?: string }[]; reason: BatchResult["reason"] };
    const origin = await siteOrigin();
    const results = await Promise.all(
      items.map(async (it) => {
        if (!it.phone) return { id: it.id, ok: false, provider: provider.name, messageId: null, errorCode: "no_phone" };
        const text = buildDmSms({ body: it.body ?? camp.body, lastName: it.lastName, senderName: s.sender_name!, origin, token: it.token });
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
    // 端末ごとに URL に端末の番号を付ける（受けた端末から返事を送るため。P2-DM-18）
    const ok = await Promise.all(devices.map((d) => provider.registerInbound(d.key, `${url}&d=${encodeURIComponent(d.key)}`)));
    return { ok: true, data: { registered: ok.filter(Boolean).length, total: devices.length } };
  } catch (e) {
    return fail(e);
  }
}

const testSchema = z.object({
  channel,
  to: z.string().trim().min(3).max(200),
  lastName: z.string().trim().min(1).max(20),
  subject: z.string().trim().max(120),
  body: z.string().trim().min(1).max(4000),
});

/** 携帯番号（090-1234-5678 など）を +81 形式にする。携帯以外は null */
function toMobileE164(v: string) {
  const d = v.replace(/[^\d+]/g, "");
  const e = d.startsWith("+81") ? d : d.startsWith("0") ? `+81${d.slice(1)}` : d;
  return /^\+81[789]0\d{8}$/.test(e) ? e : null;
}

/**
 * テスト送信（P2-DM-04）：本番の配信前に、自分の携帯・メールへ同じ文面を 1 通送って届き方を確認する。
 * リンク先は本番と同じ専用ページだが、テスト用リンクなので開封・予約・反応は記録しない。
 * 送り先の番号・アドレスはログに出さない。テストの予約に Meet の URL を送るためだけに 7 日間保存する（P2-DM-08）。
 */
export async function sendTestDm(input: z.input<typeof testSchema>): Promise<R<{ live: boolean }>> {
  try {
    await authorize("dm.manage");
    const p = testSchema.parse(input);
    if (!hasNamePlaceholder(p.body)) throw new AppError("NO_NAME", "本文に宛名 {姓} を入れてください");
    const supabase = await createSupabaseServer();
    const { data: rule } = await supabase.from("call_rules").select("value").eq("key", "dm_settings").maybeSingle();
    const s = (rule?.value ?? {}) as Partial<DmSettings>;
    const origin = await siteOrigin();

    if (p.channel === "sms") {
      const phone = toMobileE164(p.to);
      if (!phone) throw new AppError("BAD_PHONE", "携帯電話の番号（070・080・090）を入力してください");
      if ([...p.body].length > SMS_BODY_MAX) throw new AppError("TOO_LONG", `SMS の本文は ${SMS_BODY_MAX} 文字までです`);
      if (!s.sender_name?.trim() || !s.sender_address?.trim() || !s.sender_contact?.trim()) throw new Error("SENDER_NOT_SET");
      const provider = getSmsProvider();
      if (!provider) throw new AppError("SMS_NOT_SET", "SMS 送信用の端末（SMS_GATEWAY_ACCOUNTS）が設定されていません");
      const device = provider.devices()[0];
      if (!device) throw new AppError("SMS_NOT_SET", "SMS 送信用の端末が見つかりません");
      const { data: token, error } = await supabase.rpc("dm_test_link_create", { p_last_name: p.lastName, p_channel: "sms", p_dest: phone });
      if (error) throw new Error(error.message);
      const text = buildDmSms({ body: p.body, lastName: p.lastName, senderName: s.sender_name, origin, token: token as string });
      const r = await provider.send(device.key, phone, text);
      if (!r.ok) throw new AppError("SEND_FAILED", `送信できませんでした（${r.errorCode}）。端末のアプリが起動しているか確認してください`);
      return { ok: true, data: { live: provider.live } };
    }

    const email = z.email().safeParse(p.to);
    if (!email.success) throw new AppError("BAD_EMAIL", "メールアドレスを確認してください");
    if (!p.subject) throw new AppError("NO_SUBJECT", "件名を入力してください");
    const sender = { name: s.sender_name ?? "", email: s.sender_email ?? "", address: s.sender_address ?? "", contact: s.sender_contact ?? "" };
    if (!senderReady(sender)) throw new Error("SENDER_NOT_SET");
    const provider = getMailProvider();
    if (!provider) throw new AppError("MAIL_NOT_SET", "メール送信サービスの鍵（BREVO_API_KEY）が設定されていません");
    const { data: token, error } = await supabase.rpc("dm_test_link_create", { p_last_name: p.lastName, p_channel: "email", p_dest: email.data });
    if (error) throw new Error(error.message);
    const mail = buildDmEmail({ subject: `【テスト】${p.subject}`, body: p.body, lastName: p.lastName, sender, origin, token: token as string });
    const r = await provider.send({ name: sender.name, email: sender.email }, { to: email.data, ...mail });
    if (!r.ok) throw new AppError("SEND_FAILED", `送信できませんでした（${r.errorCode}）`);
    return { ok: true, data: { live: provider.live } };
  } catch (e) {
    return fail(e);
  }
}
