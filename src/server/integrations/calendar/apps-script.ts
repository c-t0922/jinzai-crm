import "server-only";
import { MEET_URL_RE, type BookingEvent, type CalendarSync } from "./types";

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
  };
}
