/** 予約を社内のカレンダーに入れる（P2-DM-07）。予約ごとの key で、変更時は古い予定を消して入れ直す */
export type BookingEvent = {
  key: string;
  title: string;
  start: string; // ISO 8601
  end: string;
  description: string;
};

export interface CalendarSync {
  book(e: BookingEvent): Promise<boolean>;
  cancel(key: string): Promise<boolean>;
}
