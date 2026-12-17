/** SMS の定型文（P2-DM-19）。{姓} は送るときに相手の姓に置き換わる */
export type SmsTemplatePurpose = "dm" | "scout" | "voicemail";
export type SmsTemplate = { id: string; label: string; body: string; sortOrder: number; lpVariant: 1 | 2 | null; purpose?: SmsTemplatePurpose };

/** 定型文で送った人に見せる専用ページ（P2-DM-20）。null＝配信の設定のまま */
export const LP_VARIANT_LABEL: Record<1 | 2, string> = { 1: "LP①", 2: "LP②" };

export const SMS_TEMPLATE_LABEL_MAX = 40;
export const SMS_TEMPLATE_BODY_MAX = 300;
/** 朝のスカウト・留守電の文面は案内が長いので 400 文字まで（DB の check と同じ） */
export const SMS_TEMPLATE_BODY_MAX_LONG = 400;
