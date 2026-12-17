/** 留守電SMSを送らなかった理由（DB の vm_sms_claim の blocked と同じ値） */
export const VOICEMAIL_BLOCK_LABEL: Record<string, string> = {
  emergency_stop: "緊急停止中のため送っていません",
  disabled: "留守電SMSはオフになっています",
  no_call: "発信の記録がないため送っていません（実際に架電したときだけ送ります）",
  hours: "送信できる時間帯の外のため送っていません",
  opted_out: "配信停止の方のため送っていません",
  not_interested: "興味なしの方のため送っていません",
  review: "返信の確認待ちのため送っていません",
  refused: "架電拒否の方のため送っていません",
  no_consent: "利用許諾が未確認のため送っていません",
  invalid_phone: "電話番号が無効のため送っていません",
  no_phone: "携帯番号がないため送っていません",
  already_today: "今日はすでに留守電SMSを送っています",
  contact_limit: "この方へのSMSの上限回数に達しています",
  daily_limit: "端末の今日の送信上限に達したため送れませんでした",
  no_provider: "SMSの送信設定（端末）がありません",
  not_found: "お客様が見つかりません",
};
