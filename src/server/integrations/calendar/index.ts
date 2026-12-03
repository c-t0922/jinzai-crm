import "server-only";
import { appsScriptCalendar } from "./apps-script";
import { mockCalendar } from "./mock";
import type { CalendarSync } from "./types";

/**
 * CALENDAR_MODE: mock（カレンダーには入れず、仮の Meet URL を返す・開発用）| apps_script（社長の Google アカウントの Apps Script 経由で Google カレンダーに入れる）。
 * 本番で URL・合言葉が未設定なら null（予約自体は CRM に記録される）。
 */
export function getCalendarSync(): CalendarSync | null {
  const mode = process.env.CALENDAR_MODE ?? (process.env.NODE_ENV === "production" ? "apps_script" : "mock");
  if (mode === "mock") return mockCalendar;
  if (mode !== "apps_script") return null;
  const url = process.env.GCAL_WEBHOOK_URL ?? "";
  const secret = process.env.GCAL_WEBHOOK_SECRET ?? "";
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(url) || secret.length < 16) return null;
  return appsScriptCalendar(url, secret);
}

export { MEET_URL_RE } from "./types";
export type { BookingEvent, BookResult, BusyRange, BusyResult, CalendarSync } from "./types";
