import "server-only";
import type { BookingEvent, CalendarSync } from "./types";

/** Google Apps Script のウェブアプリ（docs/18_google_calendar.md のコード）に送る。失敗しても予約は成立させる */
export function appsScriptCalendar(url: string, secret: string): CalendarSync {
  const post = async (payload: Record<string, unknown>) => {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=utf-8" },
        body: JSON.stringify({ secret, ...payload }),
        redirect: "follow",
        signal: AbortSignal.timeout(8000),
      });
      const j = (await res.json().catch(() => null)) as { ok?: boolean } | null;
      if (!j?.ok) console.error("[calendar] rejected", res.status);
      return !!j?.ok;
    } catch (e) {
      console.error("[calendar] failed", e instanceof Error ? e.name : "error");
      return false;
    }
  };
  return {
    book: (e: BookingEvent) => post({ action: "book", ...e }),
    cancel: (key: string) => post({ action: "cancel", key }),
  };
}
