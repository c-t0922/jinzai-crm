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
