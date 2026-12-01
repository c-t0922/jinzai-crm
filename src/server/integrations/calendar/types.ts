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

export interface CalendarSync {
  book(e: BookingEvent): Promise<BookResult>;
  cancel(key: string): Promise<boolean>;
}

export const MEET_URL_RE = /^https:\/\/meet\.google\.com\/[a-z]{3}-[a-z]{4}-[a-z]{3}$/;
