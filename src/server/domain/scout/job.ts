import "server-only";
import { createSupabaseAdmin } from "@/lib/supabase/admin";
import { getSmsProvider } from "@/server/integrations/sms";
import { buildScoutSms, jstNow, normalizeScoutSettings, pacePerTick, plannedCount, toMinutes } from "@/lib/scout";

export type TickResult = {
  date: string;
  action: "idle" | "not_today" | "disabled" | "prepared" | "sent" | "finished" | "waiting" | "blocked";
  sent?: number;
  failed?: number;
  reason?: string | null;
  test?: boolean;
};

type Run = { id: string; status: string; planned: number; campaign_id: string | null; test_mode: boolean };
type Claimed = { id: string; token: string; phone: string | null; lastName: string; fullName: string; deviceKey: string; body?: string };

/** 配信を準備する時刻（開始の何分前に対象者を確定するか） */
const PREPARE_MINUTES = 15;

/**
 * 1 分ごとに呼ばれる自動配信（P1-SCOUT-02）。DB の状態だけを見て、その時刻にやることを 1 つ行う。
 *  1. 配信日・時間帯・オン/オフ・緊急停止を確認
 *  2. 開始 15 分前から、その日の配信グループ（対象者）を作る（2 回目以降は作らない）
 *  3. 開始〜終了の間は、終了時刻までに送り終わる速さで少しずつ送る（端末の 1 日上限の範囲）
 *  4. 終了時刻を過ぎたら締める（未送信が残れば管理者に通知・翌日に回す）
 * 同時に 2 回動いても、DB 側の行ロック・状態の固定で二重送信しない。番号・本文・氏名はログに出さない。
 */
export async function runScoutTick(origin: string | null, now = new Date()): Promise<TickResult> {
  const db = createSupabaseAdmin();
  const { date, minutes, weekday } = jstNow(now);
  const { data: rules } = await db.from("call_rules").select("key, value").in("key", ["scout_settings", "dm_settings"]);
  const s = normalizeScoutSettings(rules?.find((r) => r.key === "scout_settings")?.value);
  const dm = (rules?.find((r) => r.key === "dm_settings")?.value ?? {}) as { sender_name?: string };
  const start = toMinutes(s.start);
  const end = toMinutes(s.end);

  const { data: existing } = await db.from("scout_runs").select("id, status, planned, campaign_id, test_mode").eq("run_date", date).maybeSingle();
  let run = existing as Run | null;

  // 終了時刻を過ぎた・オフ・緊急停止：送らずに締めるだけ
  if (run && run.status === "sending" && minutes >= end) {
    if (!s.enabled) await db.rpc("scout_run_issue", { p_run: run.id, p_issue: "disabled" });
    await db.rpc("scout_run_finish", { p_run: run.id });
    return { date, action: "finished" };
  }
  if (!s.enabled) return { date, action: "disabled" };
  if (s.emergency_stop) {
    if (run?.status === "sending") await db.rpc("scout_run_issue", { p_run: run.id, p_issue: "emergency_stop" });
    return { date, action: "blocked", reason: "emergency_stop" };
  }
  if (!run && plannedCount(s, date, weekday) === 0) return { date, action: "not_today" };
  if (minutes < start - PREPARE_MINUTES || minutes >= end) return { date, action: "idle" };

  const provider = getSmsProvider();
  if (!run) {
    const { data, error } = await db.rpc("scout_run_ensure", { p_date: date, p_test: provider ? !provider.live : false });
    if (error) throw new Error(`scout_run_ensure: ${error.code ?? error.message}`);
    run = data as Run;
  }
  if (run.status !== "sending") return { date, action: "idle" };
  if (minutes < start) return { date, action: "prepared" };
  if (s.paused) {
    await db.rpc("scout_run_issue", { p_run: run.id, p_issue: "paused" });
    return { date, action: "waiting", reason: "paused" };
  }
  if (!origin) {
    await db.rpc("scout_run_issue", { p_run: run.id, p_issue: "no_origin" });
    return { date, action: "blocked", reason: "no_origin" };
  }
  if (!provider) {
    await db.rpc("scout_run_issue", { p_run: run.id, p_issue: "no_provider" });
    return { date, action: "blocked", reason: "no_provider" };
  }
  // テスト（実際には送らない）で始めた日は、途中で本番に切り替えても本番送信しない（逆も同じ）
  if (run.test_mode === provider.live) {
    await db.rpc("scout_run_issue", { p_run: run.id, p_issue: "mode_changed" });
    return { date, action: "blocked", reason: "mode_changed" };
  }

  const { count } = await db.from("dm_recipients").select("id", { count: "exact", head: true }).eq("campaign_id", run.campaign_id!).eq("status", "queued");
  const n = pacePerTick(count ?? 0, end - minutes, s.interval_seconds);
  if (n === 0) {
    await db.rpc("scout_run_finish", { p_run: run.id });
    return { date, action: "finished" };
  }
  const { data: claimed, error } = await db.rpc("scout_claim", { p_run: run.id, p_devices: provider.devices().map((d) => d.key), p_n: n });
  if (error) throw new Error(`scout_claim: ${error.code ?? error.message}`);
  const { items, reason } = claimed as { items: Claimed[]; reason: string | null };
  if (!items.length) return { date, action: "waiting", reason, test: !provider.live };

  const results = [];
  // 1 件ずつ順に送る（端末から短時間に連続しないよう、1 回の呼び出しは多くても 10 通）
  for (const it of items) {
    if (!it.phone) {
      results.push({ id: it.id, ok: false, provider: provider.name, messageId: null, errorCode: "no_phone" });
      continue;
    }
    const text = buildScoutSms({
      body: it.body ?? "", lastName: it.lastName, fullName: it.fullName, origin, token: it.token,
      serviceName: s.service_name, senderName: dm.sender_name ?? "",
    });
    const r = await provider.send(it.deviceKey, it.phone, text);
    results.push({ id: it.id, ok: r.ok, provider: provider.name, messageId: r.ok ? r.messageId : null, errorCode: r.ok ? null : r.errorCode });
  }
  const { error: recErr } = await db.rpc("scout_record_results", { p_results: results });
  if (recErr) throw new Error(`scout_record_results: ${recErr.code ?? recErr.message}`);
  const sent = results.filter((r) => r.ok).length;
  return { date, action: "sent", sent, failed: results.length - sent, test: !provider.live };
}

/**
 * 専用ページの URL に使う公開 URL。ジョブはブラウザからの呼び出しではないため、APP_ORIGIN か、
 * 管理者が設定を保存したときに記録した URL を使う。どちらも無く、呼び出し元が内部の URL なら null（送らない）
 */
export async function scoutOrigin(fallback: string): Promise<string | null> {
  const env = process.env.APP_ORIGIN?.trim();
  if (env) return env.replace(/\/$/, "");
  const db = createSupabaseAdmin();
  const { data } = await db.from("call_rules").select("value").eq("key", "scout_settings").maybeSingle();
  const o = (data?.value as { app_origin?: string | null } | null)?.app_origin;
  if (o && /^https?:\/\/[^/]+$/.test(o)) return o.replace(/\/$/, "");
  return /\.internal$/.test(new URL(fallback).hostname) ? null : fallback.replace(/\/$/, "");
}
