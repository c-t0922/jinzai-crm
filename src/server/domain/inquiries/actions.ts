"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createSupabaseServer } from "@/lib/supabase/server";
import { authorize, AppError } from "@/server/auth/session";
import { sha256Hex } from "@/lib/web-inquiry";

type R<T> = { ok: true; data: T } | { ok: false; error: string };

function fail(e: unknown): { ok: false; error: string } {
  if (e instanceof AppError) return { ok: false, error: e.message };
  const m = e instanceof Error ? e.message : String(e);
  if (m.includes("FORBIDDEN")) return { ok: false, error: "この操作を行う権限がありません" };
  if (m.includes("SYSTEM_CHANNEL")) return { ok: false, error: "この経路は分類の決まりで使うため、分類の変更・無効化はできません" };
  if (m.includes("VALIDATION")) return { ok: false, error: "入力内容を確認してください" };
  if (m.includes("NOT_FOUND")) return { ok: false, error: "対象が見つかりません（すでに処理済みの可能性があります）" };
  console.error("[inquiries] action failed", m.slice(0, 120));
  return { ok: false, error: "処理に失敗しました" };
}

/** 受信用 API キーを発行する（管理者）。キーは画面に 1 回だけ表示し、DB にはハッシュだけ残す */
export async function issueInquiryApiKey(input: { label: string; environment: "test" | "live" }): Promise<R<{ key: string }>> {
  try {
    await authorize("admin.integrations");
    const v = z.object({ label: z.string().trim().min(1).max(40), environment: z.enum(["test", "live"]) }).parse(input);
    const key = `iegao_${v.environment}_${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url")}`;
    const supabase = await createSupabaseServer();
    const { error } = await supabase.rpc("inquiry_api_key_create", {
      p_label: v.label, p_env: v.environment, p_prefix: key.slice(0, 16), p_hash: await sha256Hex(key),
    });
    if (error) throw new Error(error.message);
    revalidatePath("/admin/lp");
    return { ok: true, data: { key } };
  } catch (e) {
    return fail(e);
  }
}

export async function revokeInquiryApiKey(id: string): Promise<R<null>> {
  try {
    await authorize("admin.integrations");
    const supabase = await createSupabaseServer();
    const { error } = await supabase.rpc("inquiry_api_key_revoke", { p_id: z.string().uuid().parse(id) });
    if (error) throw new Error(error.message);
    revalidatePath("/admin/lp");
    return { ok: true, data: null };
  } catch (e) {
    return fail(e);
  }
}

/** 処理に失敗して受付箱に残った問い合わせを再処理する（管理者） */
export async function retryInquiryInbox(id: string): Promise<R<{ inquiryId: string | null }>> {
  try {
    await authorize("admin.integrations");
    const supabase = await createSupabaseServer();
    const { data, error } = await supabase.rpc("web_inquiry_retry", { p_inbox: z.string().uuid().parse(id) });
    if (error) throw new Error(error.message);
    const r = data as { ok: boolean; inquiryId?: string; code?: string };
    revalidatePath("/admin/lp");
    if (!r.ok) return { ok: false, error: `再処理できませんでした（エラーコード ${r.code ?? "不明"}）` };
    return { ok: true, data: { inquiryId: r.inquiryId ?? null } };
  } catch (e) {
    return fail(e);
  }
}

export async function discardInquiryInbox(id: string): Promise<R<null>> {
  try {
    await authorize("admin.integrations");
    const supabase = await createSupabaseServer();
    const { error } = await supabase.rpc("web_inquiry_inbox_discard", { p_inbox: z.string().uuid().parse(id) });
    if (error) throw new Error(error.message);
    revalidatePath("/admin/lp");
    return { ok: true, data: null };
  } catch (e) {
    return fail(e);
  }
}

/** 担当の割り当て（順番に割り当てる担当候補）と初回対応の目安（分） */
export async function saveInquiryRouting(input: { assignees: string[]; slaMinutes: number }): Promise<R<null>> {
  try {
    await authorize("admin.rules");
    const v = z.object({ assignees: z.array(z.string().uuid()).max(20), slaMinutes: z.number().int().min(5).max(1440) }).parse(input);
    const supabase = await createSupabaseServer();
    const { error } = await supabase.rpc("web_inquiry_routing_set", { p_assignees: v.assignees, p_sla_minutes: v.slaMinutes });
    if (error) throw new Error(error.message);
    revalidatePath("/admin/lp");
    return { ok: true, data: null };
  } catch (e) {
    return fail(e);
  }
}

const channelSchema = z.object({
  code: z.string().trim().regex(/^[a-z][a-z0-9_]{1,39}$/, "英小文字で始まる英小文字・数字・_（2〜40文字）"),
  label: z.string().trim().min(1).max(40),
  category: z.enum(["existing", "organic_search", "generative_ai", "social", "referral", "direct", "other", "unknown"]),
  hosts: z.array(z.string().trim().max(100)).max(30),
  utmSources: z.array(z.string().trim().max(60)).max(30),
  sortOrder: z.number().int().min(0).max(9999),
  active: z.boolean(),
});

/** 集客経路の追加・変更（管理者・PM） */
export async function saveInquiryChannel(input: z.input<typeof channelSchema>): Promise<R<null>> {
  try {
    await authorize("admin.rules");
    const r = channelSchema.safeParse(input);
    if (!r.success) return { ok: false, error: r.error.issues[0]?.message ?? "入力内容を確認してください" };
    const v = r.data;
    const supabase = await createSupabaseServer();
    const { error } = await supabase.rpc("inquiry_channel_upsert", {
      p_code: v.code, p_label: v.label, p_category: v.category, p_hosts: v.hosts, p_utm: v.utmSources, p_sort: v.sortOrder, p_active: v.active,
    });
    if (error) throw new Error(error.message);
    revalidatePath("/admin/inquiry-channels");
    return { ok: true, data: null };
  } catch (e) {
    return fail(e);
  }
}

/** 集客費用（月・円）。空欄で保存すると未入力（未計測）に戻す */
export async function saveInquiryChannelCost(input: { code: string; month: string; amount: number | null; note?: string }): Promise<R<null>> {
  try {
    await authorize("admin.rules");
    const v = z
      .object({ code: z.string().regex(/^[a-z][a-z0-9_]{1,39}$/), month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), amount: z.number().int().min(0).max(1_000_000_000).nullable(), note: z.string().max(200).optional() })
      .parse(input);
    const supabase = await createSupabaseServer();
    const { error } = await supabase.rpc("inquiry_channel_cost_set", { p_code: v.code, p_month: v.month, p_amount: v.amount, p_note: v.note ?? null });
    if (error) throw new Error(error.message);
    revalidatePath("/admin/inquiry-channels");
    return { ok: true, data: null };
  } catch (e) {
    return fail(e);
  }
}

const updateSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("take") }),
  z.object({ action: z.literal("responded") }),
  z.object({ action: z.literal("assign"), value: z.union([z.string().uuid(), z.literal("")]) }),
  z.object({ action: z.literal("status"), value: z.enum(["new", "in_progress", "contacted", "closed", "invalid"]) }),
  z.object({ action: z.literal("note"), value: z.string().max(1000) }),
]);

/** 問い合わせの対応（担当する・初回対応を記録・状況の変更・メモ） */
export async function updateInquiry(id: string, input: z.input<typeof updateSchema>): Promise<R<null>> {
  try {
    await authorize("inquiries.view");
    const v = updateSchema.parse(input);
    const supabase = await createSupabaseServer();
    const { error } = await supabase.rpc("web_inquiry_update", {
      p_id: z.string().uuid().parse(id), p_action: v.action, p_value: "value" in v ? v.value : null,
    });
    if (error) throw new Error(error.message);
    revalidatePath("/inquiries");
    revalidatePath(`/inquiries/${id}`);
    return { ok: true, data: null };
  } catch (e) {
    return fail(e);
  }
}
