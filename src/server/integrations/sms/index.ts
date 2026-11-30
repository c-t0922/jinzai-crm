import "server-only";
import { gatewaySmsProvider } from "./gateway";
import { mockSmsProvider } from "./mock";
import type { SmsProvider } from "./types";
import { parseAccounts } from "@/lib/sms-accounts";

/**
 * SMS_MODE: mock（送らない・開発用）| gateway（SMSGate クラウド）。
 * 本番で端末のアカウントが未設定なら null（送ったことにしない）。
 */
export function getSmsProvider(): SmsProvider | null {
  const mode = process.env.SMS_MODE ?? (process.env.NODE_ENV === "production" ? "gateway" : "mock");
  if (mode === "mock") return mockSmsProvider;
  if (mode === "gateway") {
    const accounts = parseAccounts(process.env.SMS_GATEWAY_ACCOUNTS);
    if (!accounts.length) return null;
    return gatewaySmsProvider(process.env.SMS_GATEWAY_URL || "https://api.sms-gate.app/3rdparty/v1", accounts);
  }
  return null;
}

export type { SmsProvider, SmsDevice } from "./types";
