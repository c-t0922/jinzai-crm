import { personalize, replyUrls } from "./dm-email";

/** SMS 本文の上限（自動で付ける案内・リンク・送信者名を除いた、入力できる文字数） */
export const SMS_BODY_MAX = 300;

/** 夜間・早朝に届かないよう、送信できる時間帯（日本時間） */
export const SMS_HOURS = { start: 9, end: 20 } as const;

/** SMS 本文を組み立てる。特定電子メール法の表示（送信者名・配信停止の方法）を必ず付ける。住所・連絡先はリンク先に表示 */
export function buildDmSms(input: { body: string; lastName: string | null; senderName: string; origin: string; token: string }) {
  const urls = replyUrls(input.origin, input.token);
  return [
    personalize(input.body, input.lastName).trim(),
    `▼専用ページ（日時のご予約）`,
    urls.reply,
    `配信停止は「停止」と返信`,
    input.senderName.trim(),
  ].join("\n");
}

/** 日本語 SMS は 1 通 70 文字（超えると分割され、料金も通数分かかる場合がある） */
export function smsSegments(text: string) {
  const n = [...text].length;
  return n <= 70 ? 1 : Math.ceil(n / 67);
}
