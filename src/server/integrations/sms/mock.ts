import "server-only";
import type { SmsProvider } from "./types";

/** 開発用：送らずに成功扱い（番号・本文はログに出さない） */
export const mockSmsProvider: SmsProvider = {
  name: "mock",
  live: false,
  devices: () => [{ key: "1", label: "端末1（開発用）" }, { key: "2", label: "端末2（開発用）" }],
  async send() {
    return { ok: true, messageId: `mock-${crypto.randomUUID()}` };
  },
  async registerInbound() {
    return true;
  },
};
