import "server-only";
import { createSupabaseServer } from "@/lib/supabase/server";
import type { SmsTemplate, SmsTemplatePurpose } from "@/lib/sms-templates";

/**
 * SMS の定型文を並び順で読む（P2-DM-19）。読めないときは空（画面は定型文なしで使える）。
 * 既定は DM・個別返信用だけ。朝のスカウト・留守電の文面（P1-SCOUT-01）は SMS管理画面で purpose を指定して読む。
 */
export async function loadSmsTemplates(purposes: SmsTemplatePurpose[] = ["dm"]): Promise<SmsTemplate[]> {
  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.from("sms_templates").select("id, label, body, sort_order, lp_variant, purpose").in("purpose", purposes).order("sort_order").order("created_at").limit(100);
  if (error) {
    console.error("[sms-templates] load failed", error.code);
    return [];
  }
  return (data ?? []).map((t) => ({ id: t.id as string, label: t.label as string, body: t.body as string, sortOrder: Number(t.sort_order), lpVariant: t.lp_variant === 1 || t.lp_variant === 2 ? t.lp_variant : null, purpose: (t.purpose ?? "dm") as SmsTemplatePurpose }));
}
