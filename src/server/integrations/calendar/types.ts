/** 予約を社内のカレンダーに入れる（P2-DM-07）。予約ごとの key で、変更時は同じ予定の時刻を直す */
export type BookingEvent = {
  key: string;
  title: string;
  start: string; // ISO 8601
  end: string;
  description: string;
};

/** meetUrl：予定に付けた Google Meet の URL（P2-DM-08。発行できなかったときは null） */
export type BookResult = { ok: boolean; meetUrl: string | null };

/** 予定が入っている時間帯（P2-DM-15。担当者の Google カレンダーの空き状況） */
export type BusyRange = { start: string; end: string };
/**
 * configured：Apps Script 側で空き状況を見るカレンダー（BUSY_CALENDARS）が設定されているか。
 * ok=false（未対応の古いコード・通信失敗・カレンダーを読めない）のときは、予約枠を絞らずに全部出す（予約を止めない）。
 */
export type BusyResult = { ok: boolean; configured: boolean; busy: BusyRange[]; error?: string };

export interface CalendarSync {
  book(e: BookingEvent): Promise<BookResult>;
  cancel(key: string): Promise<boolean>;
  busy(timeMin: string, timeMax: string): Promise<BusyResult>;
}

export const MEET_URL_RE = /^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/;
