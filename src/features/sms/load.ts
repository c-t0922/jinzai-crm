import "server-only";
import { createSupabaseServer } from "@/lib/supabase/server";
import type { SmsThreadData, SmsThreadRow } from "./sms-inbox";
import { loadSmsTemplates } from "./templates-load";

/** 会話の一覧・選んだ会話・送信者名をまとめて読む（P2-DM-18）。権限は DB の関数で確認する */
export async function loadSmsInbox(sel: { contact?: string; message?: string } | null) {
  const supabase = await createSupabaseServer();
  const [list, thread, rule, templates, contact] = await Promise.all([
    supabase.rpc("sms_threads", { p_unread: false, p_limit: 200 }),
    sel ? supabase.rpc("sms_thread", sel.contact ? { p_contact: sel.contact } : { p_message: sel.message }) : Promise.resolve({ data: null, error: null }),
    supabase.from("call_rules").select("value").eq("key", "dm_settings").maybeSingle(),
    // 定型文（P2-DM-19）と、定型文の {姓} を置き換えるための姓。読めなければ定型文なし・「お客様」になる
    sel?.contact ? loadSmsTemplates() : Promise.resolve([]),
    sel?.contact ? supabase.from("contacts").select("last_name").eq("id", sel.contact).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  return {
    threads: (list.data ?? []) as SmsThreadRow[],
    listError: !!list.error,
    thread: (thread.error ? null : thread.data) as SmsThreadData | null,
    templates,
    lastName: (contact.data?.last_name as string | null | undefined) ?? null,
    senderName: String((rule.data?.value as { sender_name?: string } | null)?.sender_name ?? ""),
  };
}
