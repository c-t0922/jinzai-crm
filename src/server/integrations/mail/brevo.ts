import "server-only";
import type { MailProvider } from "./types";

/**
 * Brevo（旧 Sendinblue）の送信 API。無料プランは 1 日 300 通まで。
 * 送信元アドレスは Brevo の管理画面で認証（送信者の確認）済みであること。
 */
export function brevoMailProvider(apiKey: string): MailProvider {
  return {
    name: "brevo",
    live: true,
    async send(from, msg) {
      try {
        const res = await fetch("https://api.brevo.com/v3/smtp/email", {
          method: "POST",
          headers: { "api-key": apiKey, "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({
            sender: { name: from.name, email: from.email },
            to: [{ email: msg.to }],
            subject: msg.subject,
            textContent: msg.text,
            htmlContent: msg.html,
            headers: {
              "List-Unsubscribe": `<${msg.unsubscribeUrl}>`,
              "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
            },
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) return { ok: false, errorCode: `http_${res.status}` };
        const body = (await res.json().catch(() => ({}))) as { messageId?: string };
        return { ok: true, messageId: body.messageId ?? null };
      } catch {
        return { ok: false, errorCode: "network" };
      }
    },
  };
}
