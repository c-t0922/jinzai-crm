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

/**
 * 追いかけ SMS のひな形（2026-12-11 社長指示：「転職」ではなく「キャリア面談」として、面談担当・西島の紹介を入れる）。
 * 西島の紹介は専用ページ（LP①②）と同じ内容だけを使い、事実でないこと・急かしすぎる表現は書かない。
 * 専用ページ（西島の紹介・日時の予約）のリンク・停止の案内・送信者名は自動で末尾に付く
 */
export const FOLLOWUP_TEMPLATES: { key: string; label: string; sms: string }[] = [
  {
    key: "fu_opened",
    label: "ページを見た方へ（西島のキャリア面談）",
    sms: `${N}様 先日はご案内ページをご覧いただきありがとうございました。20代で不動産会社の役員を務めた西島が、${N}様の強みやこれからのキャリアを一緒に整理する無料のキャリア面談（オンライン30分）をご用意しています。ご都合のよい日時を下のページからお選びください。`,
  },
  {
    key: "fu_call",
    label: "電話希望の方へ（日時のおうかがい）",
    sms: `${N}様 ご連絡のご希望ありがとうございます。キャリア面談は担当の西島がオンライン30分・無料でお話しします。ご都合のよい日時を下のページからお選びいただくか、ご希望の時間帯をこのSMSにご返信ください。`,
  },
  {
    key: "fu_soft",
    label: "やわらかく（話を聞くだけでも）",
    sms: `${N}様 先日のご案内の件です。キャリア面談は「今後の働き方を考えたい」「自分の強みを知りたい」という段階でもお気軽にどうぞ。担当の西島がオンライン30分・無料でお話しします。下のページから日時をお選びください。`,
  },
];
