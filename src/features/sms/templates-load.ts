import "server-only";
import { createSupabaseServer } from "@/lib/supabase/server";
import type { SmsTemplate } from "@/lib/sms-templates";

/** SMS の定型文を並び順で読む（P2-DM-19）。読めないときは空（画面は定型文なしで使える） */
export async function loadSmsTemplates(): Promise<SmsTemplate[]> {
  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.from("sms_templates").select("id, label, body, sort_order, lp_variant").order("sort_order").order("created_at").limit(100);
  if (error) {
    console.error("[sms-templates] load failed", error.code);
    return [];
  }
  return (data ?? []).map((t) => ({ id: t.id as string, label: t.label as string, body: t.body as string, sortOrder: Number(t.sort_order), lpVariant: t.lp_variant === 1 || t.lp_variant === 2 ? t.lp_variant : null }));
}
