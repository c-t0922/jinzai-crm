import "server-only";
import type { MailProvider } from "./types";

/** 開発用：送信せず成功扱い（宛先はログに出さない） */
export const mockMailProvider: MailProvider = {
  name: "mock",
  live: false,
  async send() {
    return { ok: true, messageId: `mock-${crypto.randomUUID()}` };
  },
};
