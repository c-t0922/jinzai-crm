import "server-only";
import { brevoMailProvider } from "./brevo";
import { mockMailProvider } from "./mock";
import type { MailProvider } from "./types";

/**
 * MAIL_MODE: mock（送らない・開発用）| brevo（Brevo 無料プラン）。
 * 本番で鍵が無い場合は null（送信したことにしない）。
 */
export function getMailProvider(): MailProvider | null {
  const mode = process.env.MAIL_MODE ?? (process.env.NODE_ENV === "production" ? "brevo" : "mock");
  if (mode === "mock") return mockMailProvider;
  if (mode === "brevo") {
    const key = process.env.BREVO_API_KEY;
    return key ? brevoMailProvider(key) : null;
  }
  return null;
}

export type { MailProvider, MailMessage, SendResult } from "./types";
