import "server-only";
import { createSupabaseServer } from "@/lib/supabase/server";
import type { SmsThreadData, SmsThreadRow } from "./sms-inbox";

/** 会話の一覧・選んだ会話・送信者名をまとめて読む（P2-DM-18）。権限は DB の関数で確認する */
export async function loadSmsInbox(sel: { contact?: string; message?: string } | null) {
  const supabase = await createSupabaseServer();
  const [list, thread, rule] = await Promise.all([
    supabase.rpc("sms_threads", { p_unread: false, p_limit: 200 }),
    sel ? supabase.rpc("sms_thread", sel.contact ? { p_contact: sel.contact } : { p_message: sel.message }) : Promise.resolve({ data: null, error: null }),
    supabase.from("call_rules").select("value").eq("key", "dm_settings").maybeSingle(),
  ]);
  return {
    threads: (list.data ?? []) as SmsThreadRow[],
    listError: !!list.error,
    thread: (thread.error ? null : thread.data) as SmsThreadData | null,
    senderName: String((rule.data?.value as { sender_name?: string } | null)?.sender_name ?? ""),
  };
}
