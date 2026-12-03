import "server-only";
import type { CalendarSync } from "./types";

/** 開発用の架空の予定：毎日 12:00〜13:00（日本時間）が埋まっている（空き枠だけを出す動きを確認するため） */
function mockBusy(timeMin: string, timeMax: string) {
  const out: { start: string; end: string }[] = [];
  const day = 86_400_000;
  const from = Math.floor((Date.parse(timeMin) + 9 * 3600_000) / day) * day - 9 * 3600_000;
  for (let t = from; t < Date.parse(timeMax) && out.length < 120; t += day) {
    out.push({ start: new Date(t + 12 * 3600_000).toISOString(), end: new Date(t + 13 * 3600_000).toISOString() });
  }
  return out;
}

/** 開発用：カレンダーには入れず、予約ごとに決まった形式の Meet URL を返す（送信の流れを確認するため） */
export const mockCalendar: CalendarSync = {
  async book(e) {
    const a = (i: number, n: number) => Array.from(e.key.slice(i, i + n), (c) => String.fromCharCode(97 + (parseInt(c, 16) % 26))).join("");
    return { ok: true, meetUrl: `https://meet.google.com/${a(0, 3)}-${a(3, 4)}-${a(7, 3)}` };
  },
  async cancel() {
    return true;
  },
  async busy(timeMin, timeMax) {
    return { ok: true, configured: true, busy: mockBusy(timeMin, timeMax) };
  },
};
