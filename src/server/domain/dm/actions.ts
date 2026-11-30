"use server";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { createSupabaseServer } from "@/lib/supabase/server";
import { authorize, AppError } from "@/server/auth/session";
import { ruleSchema, type FilterNode } from "@/lib/filter-schema";
import { buildDmEmail, senderReady } from "@/lib/dm-email";
import { getMailProvider } from "@/server/integrations/mail";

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

export type DmPreview = { matched: number; eligible: number; excludedConsent: number; excludedSuppressed: number; excludedNoEmail: number; excludedOther: number };

export async function previewDm(filter: FilterNode): Promise<R<DmPreview>> {
  try {
    await authorize("dm.manage");
    const supabase = await createSupabaseServer();
    const { data, error } = await supabase.rpc("dm_preview", { p_filter: ruleSchema.parse(filter) });
    if (error) throw new Error(error.message);
    return { ok: true, data };
  } catch (e) {
    return fail(e);
  }
}

const createSchema = z.object({
  name: z.string().trim().min(1).max(80),
  subject: z.string().trim().min(1).max(120),
  body: z.string().trim().min(1).max(4000),
  limit: z.number().int().min(1).max(10000),
  filter: ruleSchema,
});

export async function createCampaign(input: z.input<typeof createSchema>): Promise<R<string>> {
  try {
    await authorize("dm.manage");
    const p = createSchema.parse(input);
    const supabase = await createSupabaseServer();
    const { data, error } = await supabase.rpc("dm_campaign_create", { p_name: p.name, p_subject: p.subject, p_body: p.body, p_filter: p.filter, p_limit: p.limit });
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
  sender_email: z.email().max(200),
  sender_address: z.string().trim().min(5).max(200),
  sender_contact: z.string().trim().min(5).max(200),
  daily_limit: z.number().int().min(1).max(5000),
  resend_interval_days: z.number().int().min(0).max(365),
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
