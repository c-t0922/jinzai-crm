import { smsSegments } from "./dm-sms";

/** 個別のやり取りで 1 回に送れる文字数（長いほど分割されて通数が増える） */
export const SMS_CHAT_MAX = 500;

/** 送れない理由（DB の sms_block_reason・sms_send_claim の blocked と同じ値） */
export const SMS_BLOCK_LABEL: Record<string, string> = {
  opted_out: "「停止」の連絡があったため送れません（配信停止）",
  suppressed: "架電禁止のお客様のため送れません",
  no_consent: "利用許諾が確認できていないため送れません",
  no_phone: "送れる携帯番号がありません",
  never_contacted: "まだ SMS の DM を送っていないお客様には、ここからは送れません（DM 配信から送ってください）",
  unknown_number: "登録のない番号のため、ここからは返信できません（番号は末尾4桁だけ保存しています）",
  not_found: "お客様が見つかりません",
  hours: "SMS は 9〜20 時（日本時間）に送れます",
  daily_limit: "この端末の今日の送信上限に達しました。明日送れます",
};

/** 最後に送信者名を付ける（特定電子メール法の送信者表示。返事でも付けておくと誰からか分かる） */
export function buildChatSms(body: string, senderName: string, withSender: boolean) {
  const t = body.trim();
  const name = senderName.trim();
  return withSender && name ? `${t}\n${name}` : t;
}

export { smsSegments };
