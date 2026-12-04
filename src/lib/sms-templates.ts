/** SMS の定型文（P2-DM-19）。{姓} は送るときに相手の姓に置き換わる */
export type SmsTemplate = { id: string; label: string; body: string; sortOrder: number };

export const SMS_TEMPLATE_LABEL_MAX = 40;
export const SMS_TEMPLATE_BODY_MAX = 300;
