"use server";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { createSupabaseServer } from "@/lib/supabase/server";
import { authorize, AppError } from "@/server/auth/session";
import { getSmsProvider } from "@/server/integrations/sms";
import { buildChatSms, SMS_BLOCK_LABEL, SMS_CHAT_MAX } from "@/lib/sms-chat";
import { SMS_HOURS } from "@/lib/dm-sms";

type R<T> = { ok: true; data: T } | { ok: false; error: string };

function fail(e: unknown): { ok: false; error: string } {
  if (e instanceof AppError) return { ok: false, error: e.message };
  if (e instanceof z.ZodError) return { ok: false, error: "入力内容を確認してください" };
  const m = e instanceof Error ? e.message : String(e);
  if (m.includes("FORBIDDEN")) return { ok: false, error: "権限がありません" };
  console.error("[sms-chat] action failed", m.slice(0, 160));
  return { ok: false, error: "処理に失敗しました" };
}

const sendSchema = z.object({
  contactId: z.uuid(),
  body: z.string().trim().min(1).max(SMS_CHAT_MAX),
  idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/),
  withSender: z.boolean(),
});

export type SentSms = { id: string; deviceKey: string; used: number; cap: number; live: boolean; duplicate: boolean };

/**
 * 画面からお客様に SMS を 1 通送る（P2-DM-18）。
 * 送る直前に DB 側で、配信停止・許諾・架電禁止・時間帯・端末ごとの 1 日上限を確認し、「送信中」として記録してから送る。
 * 同じ冪等キーで 2 回押されても 2 通目は送らない。番号・本文はログに出さない。
 */
export async function sendChatSms(input: z.input<typeof sendSchema>): Promise<R<SentSms>> {
  try {
    await authorize("callcenter.use");
    const p = sendSchema.parse(input);
    const provider = getSmsProvider();
    if (!provider) throw new AppError("SMS_NOT_SET", "SMS 送信用の端末（SMS_GATEWAY_ACCOUNTS）が設定されていません");
    const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Tokyo", hour: "numeric", hourCycle: "h23" }).format(new Date()));
    if (provider.live && (hour < SMS_HOURS.start || hour >= SMS_HOURS.end)) throw new AppError("SMS_HOURS", SMS_BLOCK_LABEL.hours);
    const supabase = await createSupabaseServer();
    const { data: rule } = await supabase.from("call_rules").select("value").eq("key", "dm_settings").maybeSingle();
    const senderName = String((rule?.value as { sender_name?: string } | null)?.sender_name ?? "");
    const text = buildChatSms(p.body, senderName, p.withSender);
    if ([...text].length > 1000) throw new AppError("TOO_LONG", `${SMS_CHAT_MAX} 文字までにしてください`);

    const { data, error } = await supabase.rpc("sms_send_claim", {
      p_contact: p.contactId, p_body: text, p_idem: p.idempotencyKey, p_devices: provider.devices().map((d) => d.key),
    });
    if (error) throw new Error(error.message);
    const c = data as { blocked?: string; duplicate?: boolean; id?: string; phone?: string; deviceKey?: string; used?: number; cap?: number };
    if (c.blocked) throw new AppError("BLOCKED", SMS_BLOCK_LABEL[c.blocked] ?? "送れません");
    if (c.duplicate) return { ok: true, data: { id: c.id!, deviceKey: "", used: 0, cap: 0, live: provider.live, duplicate: true } };
    if (!c.id || !c.phone || !c.deviceKey) throw new Error("CLAIM_EMPTY");

    const r = await provider.send(c.deviceKey, c.phone, text);
    const { error: e2 } = await supabase.rpc("sms_send_result", {
      p_id: c.id, p_ok: r.ok, p_external_id: r.ok ? r.messageId : null, p_error: r.ok ? null : r.errorCode,
    });
    if (e2) throw new Error(e2.message);
    revalidatePath("/messages");
    if (!r.ok) throw new AppError("SEND_FAILED", `送信できませんでした（${r.errorCode}）。端末のアプリが起動しているか確認してください`);
    return { ok: true, data: { id: c.id, deviceKey: c.deviceKey, used: c.used ?? 0, cap: c.cap ?? 0, live: provider.live, duplicate: false } };
  } catch (e) {
    return fail(e);
  }
}

const releaseSchema = z.object({
  contactId: z.uuid(),
  reason: z.string().trim().min(1).max(300),
});

/**
 * 配信停止を解除する（P2-DM-24。管理者・PM のみ）。
 * 返信の自動判定で誤って停止になった人を戻す。DB 側でも権限を確認し、元の停止の記録・解除した人・理由を残す。
 */
export async function releaseOptOut(input: z.input<typeof releaseSchema>): Promise<R<{ released: number }>> {
  try {
    await authorize("dm.manage");
    const p = releaseSchema.parse(input);
    const supabase = await createSupabaseServer();
    const { data, error } = await supabase.rpc("dm_optout_release", { p_contact: p.contactId, p_reason: p.reason });
    if (error) {
      if (error.message.includes("NOT_FOUND")) throw new AppError("NOT_FOUND", "お客様が見つかりません");
      throw new Error(error.message);
    }
    revalidatePath("/messages");
    revalidatePath(`/messages/${p.contactId}`);
    return { ok: true, data: { released: Number(data ?? 0) } };
  } catch (e) {
    return fail(e);
  }
}
