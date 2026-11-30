export type MailMessage = {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** RFC 8058 ワンクリック配信停止用 */
  unsubscribeUrl: string;
};

export type SendResult = { ok: true; messageId: string | null } | { ok: false; errorCode: string };

/** メール送信アダプタ（CLAUDE.md 原則2）。mock | brevo を MAIL_MODE で切り替える */
export interface MailProvider {
  readonly name: string;
  /** 実際に送信するか（mock は送らない） */
  readonly live: boolean;
  send(from: { name: string; email: string }, msg: MailMessage): Promise<SendResult>;
}
