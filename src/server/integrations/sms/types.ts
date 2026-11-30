export type SmsDevice = { key: string; label: string };
export type SmsSendResult = { ok: true; messageId: string | null } | { ok: false; errorCode: string };

/** SMS 送信アダプタ（CLAUDE.md 原則2）。mock | gateway（Android の SMSGate アプリ、クラウドモード） */
export interface SmsProvider {
  readonly name: string;
  readonly live: boolean;
  devices(): SmsDevice[];
  send(deviceKey: string, phoneE164: string, text: string): Promise<SmsSendResult>;
  /** 受信した SMS を CRM に転送する設定（Webhook 登録） */
  registerInbound(deviceKey: string, url: string): Promise<boolean>;
}
