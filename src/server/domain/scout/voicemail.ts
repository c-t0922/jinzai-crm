import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getSmsProvider } from "@/server/integrations/sms";
export { VOICEMAIL_BLOCK_LABEL } from "@/lib/voicemail-labels";
import { buildVoicemailSms, normalizeScoutSettings, voicemailCallerName } from "@/lib/scout";

export type VoicemailSmsResult =
  | { status: "sent"; live: boolean }
  | { status: "blocked"; reason: string }
  | { status: "failed"; reason: string }
  | { status: "skipped" };


/** 配信割合（weight）に応じて文面を選ぶ（留守電SMSの A/B） */
function pickWeighted<T extends { id: string }>(list: T[], weights: { id: string; weight: number }[]): T | undefined {
  if (list.length <= 1) return list[0];
  const w = list.map((t) => Math.max(0, weights.find((x) => x.id === t.id)?.weight ?? 0));
  const total = w.reduce((a, b) => a + b, 0);
  if (total <= 0) return list[0];
  let r = Math.random() * total;
  for (let i = 0; i < list.length; i++) {
    r -= w[i];
    if (r < 0) return list[i];
  }
  return list[list.length - 1];
}

/**
 * 留守電の結果を登録した直後に、専用の SMS を自動で送る（指示書 13 章）。担当者は文章を入力しない。
 * 送る直前に DB 側で、実際の架電記録・配信停止・同日の重複・時間帯・端末の上限を確認してから「送信中」として記録する。
 * 同じ架電への 2 回目の呼び出し（再送・連打）は冪等キー（架電の ID）で送らない。番号・本文はログに出さない。
 */
export async function sendVoicemailSms(
  supabase: SupabaseClient, p: { contactId: string; callLogId: string; resultCode: string; callerName: string },
): Promise<VoicemailSmsResult> {
  const { data: rules } = await supabase.from("call_rules").select("key, value").in("key", ["scout_settings", "dm_settings"]);
  const s = normalizeScoutSettings(rules?.find((r) => r.key === "scout_settings")?.value);
  if (!s.voicemail.enabled || !s.voicemail.result_codes.includes(p.resultCode)) return { status: "skipped" };
  const provider = getSmsProvider();
  if (!provider) return { status: "blocked", reason: "no_provider" };
  const senderName = String((rules?.find((r) => r.key === "dm_settings")?.value as { sender_name?: string } | null)?.sender_name ?? "");

  // 文面（パターンが複数あれば、送った数が少ないものから）
  const ids = s.voicemail.templates.filter((t) => t.weight > 0).map((t) => t.id);
  const { data: tpls } = ids.length
    ? await supabase.from("sms_templates").select("id, label, body").in("id", ids)
    : await supabase.from("sms_templates").select("id, label, body").eq("purpose", "voicemail").order("sort_order").limit(1);
  const tpl = pickWeighted((tpls ?? []) as { id: string; label: string; body: string }[], s.voicemail.templates);
  if (!tpl) return { status: "blocked", reason: "disabled" };
  const { data: contact } = await supabase.from("contacts").select("last_name").eq("id", p.contactId).maybeSingle();
  const text = buildVoicemailSms({
    body: tpl.body,
    lastName: (contact?.last_name as string | undefined) ?? null,
    callerName: voicemailCallerName({ useCallerName: s.voicemail.use_caller_name, fixedName: s.voicemail.sender_name, callerFullName: p.callerName }),
    senderName,
    serviceName: s.service_name,
  });

  const { data, error } = await supabase.rpc("vm_sms_claim", {
    p_contact: p.contactId, p_call_log: p.callLogId, p_body: text, p_idem: `vm-${p.callLogId}`, p_devices: provider.devices().map((d) => d.key), p_template: tpl.id,
  });
  if (error) {
    console.error("[voicemail-sms] claim failed", error.code);
    return { status: "failed", reason: "server" };
  }
  const c = data as { blocked?: string; duplicate?: boolean; id?: string; phone?: string; deviceKey?: string };
  if (c.blocked) return { status: "blocked", reason: c.blocked };
  if (c.duplicate) return { status: "blocked", reason: "already_today" };
  if (!c.id || !c.phone || !c.deviceKey) return { status: "failed", reason: "server" };
  const r = await provider.send(c.deviceKey, c.phone, text);
  await supabase.rpc("sms_send_result", { p_id: c.id, p_ok: r.ok, p_external_id: r.ok ? r.messageId : null, p_error: r.ok ? null : r.errorCode });
  if (!r.ok) return { status: "failed", reason: r.errorCode };
  return { status: "sent", live: provider.live };
}
