/** DM 専用ページの予約カレンダーの受付枠（call_rules.dm_booking）。仮仕様 E20 */
export type DmBooking = {
  weekdays: number[]; // 1=月 … 7=日
  start_hour: number;
  end_hour: number;
  slot_minutes: 15 | 30 | 60 | 90 | 120;
  capacity: number; // 1 枠に受ける人数（架電担当の人数）
  days_ahead: number;
  lead_hours: number; // 何時間後の枠から受け付けるか
  valid_days: number; // 送信日から何日間ご案内を有効にするか（0=期限なし）
};

export const DM_BOOKING_DEFAULT: DmBooking = { weekdays: [1, 2, 3, 4, 5], start_hour: 10, end_hour: 19, slot_minutes: 60, capacity: 2, days_ahead: 14, lead_hours: 2, valid_days: 14 };

/** 面談 1 件の長さ（分）。カレンダーの予定・お客様の「カレンダーに追加」もこの長さ */
export const DM_MEETING_MINUTES = 30;

type Range = { start: string; end: string };
type SlotDay = { date: string; slots: { at: string; ok: boolean; left?: number }[] };

/** at から面談の長さの間に、担当者の予定（busy）が 1 分でも重なるか */
export function overlapsBusy(at: string, busy: Range[], minutes = DM_MEETING_MINUTES): boolean {
  const s = Date.parse(at);
  const e = s + minutes * 60_000;
  return busy.some((b) => Date.parse(b.start) < e && Date.parse(b.end) > s);
}

/**
 * 担当者（西島さん）の予定と重なる枠を除き、空いている枠だけを残す（P2-DM-15）。
 * 枠が全部消えた日は、日付だけ残して「満席」と表示する（空の日を詰めると曜日の並びが分かりにくいため）。
 */
export function freeSlots<D extends SlotDay>(days: D[], busy: Range[], minutes = DM_MEETING_MINUTES): D[] {
  if (busy.length === 0) return days;
  return days.map((d) => ({ ...d, slots: d.slots.filter((s) => !overlapsBusy(s.at, busy, minutes)) }));
}
