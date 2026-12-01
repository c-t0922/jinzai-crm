import "server-only";
import type { CalendarSync } from "./types";

/** 開発用：カレンダーには入れず、予約ごとに決まった形式の Meet URL を返す（送信の流れを確認するため） */
export const mockCalendar: CalendarSync = {
  async book(e) {
    const a = (i: number, n: number) => Array.from(e.key.slice(i, i + n), (c) => String.fromCharCode(97 + (parseInt(c, 16) % 26))).join("");
    return { ok: true, meetUrl: `https://meet.google.com/${a(0, 3)}-${a(3, 4)}-${a(7, 3)}` };
  },
  async cancel() {
    return true;
  },
};
