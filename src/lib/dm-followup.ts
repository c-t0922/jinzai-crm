import { PLACEHOLDER_LAST_NAME as N } from "./dm-email";

/** 追いかけ配信（P2-DM-25）で選べる反応の種類。DB の dm_followup_kind と同じ値 */
export const FOLLOWUP_KINDS = ["opened", "call_wanted", "replied", "booked"] as const;
export type FollowupKind = (typeof FOLLOWUP_KINDS)[number];

export const FOLLOWUP_KIND_LABEL: Record<FollowupKind, { label: string; hint: string }> = {
  opened: { label: "専用ページを見ただけ", hint: "ページは開いたが、予約・電話希望はまだ" },
  call_wanted: { label: "電話希望（日時の予約なし）", hint: "「電話がほしい」と押したが、日時は選んでいない" },
  replied: { label: "SMSで返信があった", hint: "返信の内容は「SMSのやり取り」で確認できます" },
  booked: { label: "予約済み", hint: "予約日時のご案内・リマインドに" },
};

/** 初期の選択：反応したがまだ予約していない人 */
export const FOLLOWUP_DEFAULT_KINDS: FollowupKind[] = ["opened", "call_wanted"];

/** 追いかけ SMS のひな形。事実でないこと・急かしすぎる表現は書かない。専用ページのリンク・停止の案内・送信者名は自動で末尾に付く */
export const FOLLOWUP_TEMPLATES: { key: string; label: string; sms: string }[] = [
  {
    key: "fu_opened",
    label: "ページを見た方へ（ひと押し）",
    sms: `${N}様 先日はご案内ページをご覧いただきありがとうございました。お仕事のご相談は15分ほど・無料です。「話を聞くだけ」でも大歓迎ですので、ご都合のよい日時を下のページからお選びください。`,
  },
  {
    key: "fu_call",
    label: "電話希望の方へ（日時のおうかがい）",
    sms: `${N}様 お電話のご希望ありがとうございます。担当者からご連絡する日時を、下のページからお選びいただけますか。ご都合のよい時間帯をこのSMSに返信いただいても大丈夫です。`,
  },
  {
    key: "fu_soft",
    label: "やわらかく（情報だけでも）",
    sms: `${N}様 先日のご案内の件です。今すぐの転職でなくても、相場やお仕事の情報だけお伝えすることもできます。ご興味があれば、下のページから日時をお選びください。`,
  },
];
