"use server";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { createSupabaseServer } from "@/lib/supabase/server";
import { authorize, AppError } from "@/server/auth/session";
import { SMS_TEMPLATE_BODY_MAX, SMS_TEMPLATE_BODY_MAX_LONG, SMS_TEMPLATE_LABEL_MAX } from "@/lib/sms-templates";

type R<T> = { ok: true; data: T } | { ok: false; error: string };

function fail(e: unknown): { ok: false; error: string } {
  if (e instanceof AppError) return { ok: false, error: e.message };
  if (e instanceof z.ZodError) return { ok: false, error: "名前と本文を入力してください（本文は300文字まで）" };
  const m = e instanceof Error ? e.message : String(e);
  if (m.includes("FORBIDDEN") || m.includes("row-level security")) return { ok: false, error: "権限がありません" };
  console.error("[sms-templates] action failed", m.slice(0, 160));
  return { ok: false, error: "処理に失敗しました" };
}

const saveSchema = z.object({
  id: z.uuid().nullish(),
  label: z.string().trim().min(1).max(SMS_TEMPLATE_LABEL_MAX),
  body: z.string().trim().min(1).max(SMS_TEMPLATE_BODY_MAX_LONG),
  purpose: z.enum(["dm", "scout", "voicemail"]).default("dm"),
  sortOrder: z.number().int().min(0).max(100000),
  lpVariant: z.union([z.literal(1), z.literal(2)]).nullish(),
});

function refresh() {
  revalidatePath("/dm");
  revalidatePath("/dm/new");
  revalidatePath("/messages", "layout");
  revalidatePath("/sms");
}

/** SMS の定型文を追加・変更する（P2-DM-19）。管理者・PM のみ（DB の RLS でも確認） */
export async function saveSmsTemplate(input: z.input<typeof saveSchema>): Promise<R<string>> {
  try {
    const p = saveSchema.parse(input);
    // 朝の自動配信・留守電の文面は自動で大勢に届くので、変更はシステム管理者だけ（P1-SCOUT-01）
    const me = await authorize(p.purpose === "dm" ? "dm.manage" : "scout.manage");
    if (p.purpose === "dm" && [...p.body].length > SMS_TEMPLATE_BODY_MAX) throw new z.ZodError([]);
    if (p.purpose === "scout" && !p.body.includes("{URL}")) throw new AppError("VALIDATION", "スカウトの文面には {URL}（専用ページのリンク）を入れてください");
    const supabase = await createSupabaseServer();
    const row = { label: p.label, body: p.body, sort_order: p.sortOrder, lp_variant: p.lpVariant ?? null, purpose: p.purpose };
    const q = p.id
      ? supabase.from("sms_templates").update(row).eq("id", p.id).select("id").single()
      : supabase.from("sms_templates").insert({ ...row, created_by: me.id }).select("id").single();
    const { data, error } = await q;
    if (error) throw new Error(error.code === "PGRST116" ? "FORBIDDEN" : error.message);
    refresh();
    return { ok: true, data: data.id as string };
  } catch (e) {
    return fail(e);
  }
}

/** SMS の定型文を削除する（P2-DM-19）。送った SMS には影響しない */
export async function deleteSmsTemplate(id: string): Promise<R<null>> {
  try {
    const me = await authorize("dm.manage");
    const supabase = await createSupabaseServer();
    const { data: cur } = await supabase.from("sms_templates").select("purpose").eq("id", z.uuid().parse(id)).maybeSingle();
    if (cur && cur.purpose !== "dm") {
      // 朝の自動配信・留守電の文面：管理者だけ。設定で使っている文面は消せない（配信が止まらないように）
      if (!me.roles.includes("admin")) throw new AppError("FORBIDDEN", "この文面はシステム管理者だけが削除できます");
      const { data: rule } = await supabase.from("call_rules").select("value").eq("key", "scout_settings").maybeSingle();
      const v = (rule?.value ?? {}) as { templates?: { id: string; weight: number }[]; voicemail?: { templates?: { id: string; weight: number }[] } };
      const used = [...(v.templates ?? []), ...(v.voicemail?.templates ?? [])].some((t) => t.id === id && t.weight > 0);
      if (used) throw new AppError("IN_USE", "自動配信の設定で使っている文面です。設定の割合を 0% にしてから削除してください");
    }
    const { data, error } = await supabase.from("sms_templates").delete().eq("id", z.uuid().parse(id)).select("id");
    if (error) throw new Error(error.message);
    if (!data?.length) throw new Error("FORBIDDEN");
    refresh();
    return { ok: true, data: null };
  } catch (e) {
    return fail(e);
  }
}
