"use server";
/**
 * 架電センターの Server Actions（docs/07 架電センター）。
 * 権限チェック：authorize()（API層）→ RPC 内の can_call_role()/can_view_contact()（DB層）
 */
import { z } from "zod";
import { createSupabaseServer } from "@/lib/supabase/server";
import { authorize, AppError } from "@/server/auth/session";
import { getCtiProvider } from "@/server/integrations/cti";
import { saveResultSchema, type SaveResultInput } from "@/lib/call-result";
import { can } from "@/lib/permissions";
import { displayPhone, maskPhone } from "@/lib/format";
import { sendVoicemailSms, type VoicemailSmsResult } from "@/server/domain/scout/voicemail";

export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: string; reason?: string; field?: string; callLogId?: string };

export type ContactCard = {
  id: string;
  name: string;
  kana: string;
  email: string | null;
  area: string;
  firstInquiryAt: string | null;
  source: string;
  sourceDetail: string | null;
  consentStatus: string;
  isSuppressed: boolean;
  callable: boolean;
  jobChangeIntent: string | null;
  tags: string[];
  queueState: string;
  callCount: number;
  lastCalledAt: string | null;
  lastCallResult: string | null;
  nextCallAt: string | null;
  phones: { id: string; display: string; isValid: boolean; isPrimary: boolean }[];
  history: { at: string; result: string; label: string; category: string; memo: string | null; user: string; durationSec: number | null }[];
  draft: Record<string, unknown> | null;
};

type RawCard = Omit<ContactCard, "phones"> & { phones: { id: string; e164: string; isValid: boolean; isPrimary: boolean }[] };

function wrapError(e: unknown): { ok: false; error: string } {
  if (e instanceof AppError) return { ok: false, error: e.code };
  const msg = e instanceof Error ? e.message : String(e);
  if (msg.includes("FORBIDDEN")) return { ok: false, error: "FORBIDDEN" };
  // 個人情報をログに出さない：コードのみ
  console.error("[call-center] action failed", msg.slice(0, 120));
  return { ok: false, error: "SERVER_ERROR" };
}

async function toCard(raw: RawCard | null, rolesCanSeeFull: boolean): Promise<ContactCard | null> {
  if (!raw) return null;
  return {
    ...raw,
    // 架電担当者には発信前はマスク表示（発信時にサーバー側で番号を解決する）
    phones: raw.phones.map((p) => ({
      id: p.id,
      display: rolesCanSeeFull ? displayPhone(p.e164) : maskPhone(p.e164),
      isValid: p.isValid,
      isPrimary: p.isPrimary,
    })),
  };
}

/**
 * 読み取り専用の処理だけ、API 層の権限チェックと DB 問い合わせを並行で走らせる（往復 1 回分の短縮）。
 * 権限チェックに失敗したら結果は捨てて例外にする。DB 側でも RPC 内で権限を検証している。
 */
async function readAuthorized<T>(fn: () => Promise<T>): Promise<T> {
  const auth = authorize("callcenter.use");
  const data = fn();
  data.catch(() => undefined); // 権限エラー時の未処理拒否を防ぐ
  await auth;
  return data;
}

const tabSchema = z.enum(["today", "recall", "new", "untouched"]);
const scoutTabSchema = z.string().regex(/^scout:(today|backlog|recall|callback|interview|diagnosis)$/);
type ScoutRow = { contactId: string; name: string; area: string | null; callState: string; nextCallAt: string | null; callCount: number; lastResult: string | null; rank: string; lockedByOther: boolean; openCount: number };
type Stats = { calls: number; connects: number; appointments: number; goalAppointments: number | null; monthAppointments: number };

async function rpcQueue(tab: string) {
  const supabase = await createSupabaseServer();
  // 本日の架電（朝のスカウトSMS）の優先順をそのまま左の一覧に出す（P1-SCOUT-05）
  if (tab.startsWith("scout:")) {
    const view = scoutTabSchema.parse(tab).slice(6);
    const { data, error } = await supabase.rpc("scout_today", { p_view: view, p_date: null });
    if (error) throw new Error(error.message);
    const rows = ((data as { items: ScoutRow[] }).items ?? []).filter((r) => r.callState === "untouched" || r.callState === "recall");
    return {
      items: rows.slice(0, 200).map((r, i) => ({
        id: r.contactId, name: r.name, area: r.area, queueState: r.callState, nextCallAt: r.nextCallAt, callCount: r.callCount,
        lastCallResult: r.lastResult, rank: i, source: "scout", lockedByOther: r.lockedByOther, scoutRank: r.rank, openCount: r.openCount,
      })),
      counts: { scout: rows.length, total: rows.length },
    };
  }
  const { data, error } = await supabase.rpc("cc_queue", { p_tab: tabSchema.parse(tab), p_limit: 100 });
  if (error) throw new Error(error.message);
  return data as unknown;
}
async function rpcStats() {
  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.rpc("cc_today_stats");
  if (error) throw new Error(error.message);
  return data as Stats;
}

export async function getQueue(tab: string): Promise<ActionResult<unknown>> {
  try {
    return { ok: true, data: await readAuthorized(() => rpcQueue(tab)) };
  } catch (e) {
    return wrapError(e);
  }
}

/** 左の架電キューと今日の実績をまとめて取得（サーバーアクションは 1 件ずつ順に処理されるため、呼び出し回数を減らす） */
export async function getSidePanel(tab: string): Promise<ActionResult<{ queue: unknown; stats: Stats }>> {
  try {
    const [queue, stats] = await readAuthorized(() => Promise.all([rpcQueue(tab), rpcStats()]));
    return { ok: true, data: { queue, stats } };
  } catch (e) {
    return wrapError(e);
  }
}

const scoutViewSchema = z.enum(["today", "backlog", "recall", "callback", "interview", "diagnosis"]);

/** 次の顧客。scoutView を渡すと「本日の架電」の優先順位（S→A→B→C）で取る（P1-SCOUT-05） */
export async function nextContact(skipId?: string | null, scoutView?: string | null): Promise<ActionResult<{ contact: ContactCard | null; lockExpiresAt?: string }>> {
  try {
    const me = await authorize("callcenter.use");
    const supabase = await createSupabaseServer();
    const { data, error } = scoutView
      ? await supabase.rpc("cc_next_scout", { p_skip: skipId ?? null, p_view: scoutViewSchema.parse(scoutView) })
      : await supabase.rpc("cc_next", { p_skip: skipId ?? null });
    if (error) throw new Error(error.message);
    return { ok: true, data: { contact: await toCard(data.contact, can(me.roles, "contacts.viewAllPhones")), lockExpiresAt: data.lockExpiresAt } };
  } catch (e) {
    return wrapError(e);
  }
}

export async function openContact(contactId: string): Promise<ActionResult<{ contact: ContactCard | null; blockReason?: string | null }>> {
  try {
    const me = await authorize("callcenter.use");
    const supabase = await createSupabaseServer();
    const { data, error } = await supabase.rpc("cc_open", { p_contact: z.uuid().parse(contactId) });
    if (error) throw new Error(error.message);
    if (data.error) return { ok: false, error: data.error };
    return { ok: true, data: { contact: await toCard(data.contact, can(me.roles, "contacts.viewAllPhones")), blockReason: data.blockReason } };
  } catch (e) {
    return wrapError(e);
  }
}

export async function heartbeat(contactId: string): Promise<ActionResult<string | null>> {
  try {
    await authorize("callcenter.use");
    const supabase = await createSupabaseServer();
    const { data, error } = await supabase.rpc("cc_heartbeat", { p_contact: z.uuid().parse(contactId) });
    if (error) throw new Error(error.message);
    return { ok: true, data };
  } catch (e) {
    return wrapError(e);
  }
}

export async function releaseContact(contactId: string): Promise<ActionResult<null>> {
  try {
    await authorize("callcenter.use");
    const supabase = await createSupabaseServer();
    await supabase.rpc("cc_release", { p_contact: z.uuid().parse(contactId) });
    return { ok: true, data: null };
  } catch (e) {
    return wrapError(e);
  }
}

/** 発信：DB で直前チェック（許諾・架電禁止・ロック・時間帯・二重発信）→ CTI で発信 */
export async function startCall(input: { contactId: string; idempotencyKey: string; phoneId?: string | null; scriptId?: string | null }): Promise<
  ActionResult<{ callLogId: string; startedAt: string; isDemo: boolean; provider: string; displayNumber: string }>
> {
  try {
    await authorize("callcenter.use");
    const p = z
      .object({ contactId: z.uuid(), idempotencyKey: z.string().min(8), phoneId: z.uuid().nullish(), scriptId: z.uuid().nullish() })
      .parse(input);
    const cti = getCtiProvider();
    const supabase = await createSupabaseServer();
    const { data, error } = await supabase.rpc("cc_start_call", {
      p_contact: p.contactId,
      p_idempotency_key: p.idempotencyKey,
      p_phone_id: p.phoneId ?? null,
      p_script: p.scriptId ?? null,
      p_provider: cti.name,
      p_is_demo: cti.isDemo,
    });
    if (error) throw new Error(error.message);
    if (data.error) return { ok: false, error: data.error, reason: data.reason, callLogId: data.callLogId };
    try {
      const { providerCallId } = await cti.dial({ callLogId: data.callLogId, toE164: data.toE164 });
      await supabase.rpc("cc_update_call", { p_call: data.callLogId, p_status: "ringing", p_provider_call_id: providerCallId });
    } catch (dialErr) {
      await supabase.rpc("cc_update_call", { p_call: data.callLogId, p_status: "failed", p_error: "dial_failed" });
      throw dialErr;
    }
    return {
      ok: true,
      data: { callLogId: data.callLogId, startedAt: data.startedAt, isDemo: cti.isDemo, provider: cti.name, displayNumber: displayPhone(data.toE164) },
    };
  } catch (e) {
    return wrapError(e);
  }
}

const statusSchema = z.enum(["ringing", "in_progress", "completed", "failed", "no_answer", "busy", "canceled"]);

/** モック端末からの通話ステータス報告（本番 CTI では Webhook が source of truth） */
export async function reportCallStatus(callLogId: string, status: string): Promise<ActionResult<{ status: string; durationSec: number | null }>> {
  try {
    await authorize("callcenter.use");
    const supabase = await createSupabaseServer();
    const { data, error } = await supabase.rpc("cc_update_call", { p_call: z.uuid().parse(callLogId), p_status: statusSchema.parse(status) });
    if (error) throw new Error(error.message);
    return { ok: true, data };
  } catch (e) {
    return wrapError(e);
  }
}

/** 電話をかけたことが前提の結果（不在・留守電・つながった・アポ・興味なし など）。対象外・許諾未確認・配信停止・その他は除く */
const NOT_A_CALL = new Set(["not_called", "out_of_scope", "consent_unknown", "sms_stop", "other"]);

/**
 * 手持ち電話の架電記録（CTI が手持ち・デモのときだけ）。作れなければ null（従来どおり「発信なし」で保存し、留守電SMSは送らない）。
 * 不在・留守電などは「つながらなかった通話」、つながった結果は「通話済み」として記録する。
 */
async function handheldCallLog(supabase: Awaited<ReturnType<typeof createSupabaseServer>>, contactId: string, resultCode: string, idem: string): Promise<string | null> {
  const cti = getCtiProvider();
  if (cti.name !== "manual" && cti.name !== "mock") return null;
  if (NOT_A_CALL.has(resultCode)) return null;
  const { data: m } = await supabase.from("call_result_masters").select("category, is_connected").eq("code", resultCode).maybeSingle();
  if (!m || !["unreachable", "progress", "success", "stop"].includes(m.category as string)) return null;
  const { data, error } = await supabase.rpc("cc_start_call", {
    p_contact: contactId, p_idempotency_key: `${idem}-hand`, p_phone_id: null, p_script: null, p_provider: cti.name, p_is_demo: cti.isDemo,
  });
  if (error || !data || data.error || !data.callLogId) return null;
  const status = m.is_connected ? "in_progress" : resultCode === "busy" ? "busy" : "no_answer";
  const { error: e2 } = await supabase.rpc("cc_update_call", { p_call: data.callLogId, p_status: status });
  return e2 ? null : (data.callLogId as string);
}

export async function saveResult(input: SaveResultInput): Promise<ActionResult<{ actions: { type: string; at?: string; appointmentId?: string }[]; voicemailSms?: VoicemailSmsResult }>> {
  try {
    const me = await authorize("callcenter.use");
    const parsed = saveResultSchema.safeParse(input);
    if (!parsed.success) return { ok: false, error: "VALIDATION_ERROR", field: String(parsed.error.issues[0]?.path?.[0] ?? "") };
    const p = parsed.data;
    const supabase = await createSupabaseServer();
    // 手持ちの電話でかけて「発信」を押さずに結果だけ押した場合（2026-12-17 社長指示）：
    // かけたことが前提の結果なら、ここで架電の記録を作る（許諾・架電禁止・ロック・時間帯は発信と同じく DB で再確認）
    const callLogId = p.callLogId ?? (await handheldCallLog(supabase, p.contactId, p.resultCode, p.idempotencyKey));
    const { data, error } = await supabase.rpc("cc_save_result", {
      p_contact: p.contactId,
      p_call: callLogId,
      p_result: p.resultCode,
      p_idempotency_key: p.idempotencyKey,
      p_hearing: p.hearing,
      p_memo: p.memo ?? null,
      p_next_call_at: p.nextCallAt ?? null,
      p_appointment: p.appointment
        ? { ...p.appointment, meetingUrl: p.appointment.meetingUrl || null, advisorUserId: p.appointment.advisorUserId || null }
        : null,
      p_handoff_to: null,
    });
    if (error) throw new Error(error.message);
    if (data.error) return { ok: false, error: data.error, field: data.field };
    // 留守電：専用の SMS を自動で送る（指示書 13 章。発信した架電だけ。結果の保存は送信の成否に関係なく完了している）
    let voicemailSms: VoicemailSmsResult | undefined;
    if (callLogId) {
      try {
        voicemailSms = await sendVoicemailSms(supabase, { contactId: p.contactId, callLogId, resultCode: p.resultCode, callerName: me.name });
      } catch (e) {
        console.error("[voicemail-sms] failed", (e instanceof Error ? e.message : String(e)).slice(0, 80));
        voicemailSms = { status: "failed", reason: "server" };
      }
      if (voicemailSms.status === "skipped") voicemailSms = undefined;
    }
    return { ok: true, data: { actions: data.actions, voicemailSms } };
  } catch (e) {
    return wrapError(e);
  }
}

export async function saveDraft(contactId: string, payload: Record<string, unknown>): Promise<ActionResult<null>> {
  try {
    await authorize("callcenter.use");
    const supabase = await createSupabaseServer();
    const { error } = await supabase.rpc("cc_save_draft", { p_contact: z.uuid().parse(contactId), p_payload: payload });
    if (error) throw new Error(error.message);
    return { ok: true, data: null };
  } catch (e) {
    return wrapError(e);
  }
}

export async function todayStats(): Promise<ActionResult<Stats>> {
  try {
    return { ok: true, data: await readAuthorized(rpcStats) };
  } catch (e) {
    return wrapError(e);
  }
}

/** 終了し損ねた自分の通話（ブラウザ終了・通信断の残骸）を終了する */
export async function endCall(callLogId: string): Promise<ActionResult<null>> {
  try {
    await authorize("callcenter.use");
    const supabase = await createSupabaseServer();
    const { error } = await supabase.rpc("cc_end_call", { p_call: z.uuid().parse(callLogId) });
    if (error) throw new Error(error.message);
    return { ok: true, data: null };
  } catch (e) {
    return wrapError(e);
  }
}
