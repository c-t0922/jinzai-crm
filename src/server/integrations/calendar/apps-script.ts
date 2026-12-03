import "server-only";
import { MEET_URL_RE, type BookingEvent, type BusyRange, type BusyResult, type CalendarSync } from "./types";

const isRange = (r: unknown): r is BusyRange =>
  !!r && typeof (r as BusyRange).start === "string" && typeof (r as BusyRange).end === "string" && !Number.isNaN(Date.parse((r as BusyRange).start)) && !Number.isNaN(Date.parse((r as BusyRange).end));

/** Google Apps Script のウェブアプリ（docs/18_google_calendar.md のコード）に送る。失敗しても予約は成立させる */
export function appsScriptCalendar(url: string, secret: string): CalendarSync {
  const post = async (payload: Record<string, unknown>) => {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ secret, ...payload }),
        redirect: "follow",
        signal: AbortSignal.timeout(15000),
      });
      const j = (await res.json().catch(() => null)) as { ok?: boolean; meetUrl?: unknown; error?: unknown } | null;
      if (!j?.ok) console.error("[calendar] rejected", res.status, typeof j?.error === "string" ? j.error.slice(0, 40) : "");
      const meetUrl = typeof j?.meetUrl === "string" && MEET_URL_RE.test(j.meetUrl) ? j.meetUrl : null;
      return { ok: !!j?.ok, meetUrl };
    } catch (e) {
      console.error("[calendar] failed", e instanceof Error ? e.name : "error");
      return { ok: false, meetUrl: null };
    }
  };
  return {
    book: (e: BookingEvent) => post({ action: "book", ...e }),
    cancel: async (key: string) => (await post({ action: "cancel", key })).ok,
    /** 担当者のカレンダーの埋まっている時間帯（Google カレンダーの空き状況＝予定の中身は受け取らない） */
    async busy(timeMin: string, timeMax: string): Promise<BusyResult> {
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=utf-8" },
          body: JSON.stringify({ secret, action: "busy", timeMin, timeMax }),
          redirect: "follow",
          signal: AbortSignal.timeout(6000),
        });
        const j = (await res.json().catch(() => null)) as { ok?: boolean; configured?: unknown; busy?: unknown; error?: unknown } | null;
        const error = typeof j?.error === "string" ? j.error.slice(0, 60) : undefined;
        if (!j?.ok) {
          // 古いコードのまま（action を知らない）＝未設定として扱う
          if (error === "action") return { ok: false, configured: false, busy: [], error: "old_script" };
          console.error("[calendar] busy rejected", res.status, error ?? "");
          return { ok: false, configured: true, busy: [], error: error ?? `http_${res.status}` };
        }
        const busy = Array.isArray(j.busy) ? j.busy.filter(isRange).map((r) => ({ start: r.start, end: r.end })) : [];
        return { ok: true, configured: j.configured !== false, busy, error };
      } catch (e) {
        console.error("[calendar] busy failed", e instanceof Error ? e.name : "error");
        return { ok: false, configured: true, busy: [], error: "timeout" };
      }
    },
  };
}
