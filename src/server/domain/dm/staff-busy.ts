import "server-only";
import { getCalendarSync, type BusyResult } from "@/server/integrations/calendar";

/**
 * 専用ページの予約枠を絞るための、担当者の Google カレンダーの空き状況（P2-DM-15）。
 * Apps Script への問い合わせは 1 回 1〜2 秒かかるため、同じ範囲は 60 秒だけ使い回す（DM のページが続けて開かれても Google に何度も聞かない）。
 * 失敗したときは ok=false（呼び出し側は枠を絞らない＝予約を止めない）。
 */
const TTL_MS = 60_000;
const cache = new Map<string, { at: number; value: Promise<BusyResult> }>();

/** 範囲は 1 時間単位に丸めてキャッシュを共有しやすくする */
const hour = (iso: string, up: boolean) => {
  const t = Date.parse(iso);
  const h = 3600_000;
  return new Date((up ? Math.ceil(t / h) : Math.floor(t / h)) * h).toISOString();
};

export async function getStaffBusy(timeMin: string, timeMax: string, opts: { fresh?: boolean } = {}): Promise<BusyResult> {
  const cal = getCalendarSync();
  if (!cal) return { ok: false, configured: false, busy: [], error: "no_calendar" };
  const min = hour(timeMin, false);
  const max = hour(timeMax, true);
  const key = `${min}|${max}`;
  const now = Date.now();
  const hit = cache.get(key);
  if (!opts.fresh && hit && now - hit.at < TTL_MS) return hit.value;
  const value = cal.busy(min, max);
  cache.set(key, { at: now, value });
  if (cache.size > 50) for (const [k, v] of cache) if (now - v.at >= TTL_MS) cache.delete(k);
  const r = await value;
  if (!r.ok) cache.delete(key); // 失敗は使い回さない
  return r;
}
