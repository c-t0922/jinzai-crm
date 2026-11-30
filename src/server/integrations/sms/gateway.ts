import "server-only";
import type { SmsProvider } from "./types";

/**
 * SMSGate（android-sms-gateway、オープンソース）のクラウドモード。
 * 各 Android 端末のアプリで「Cloud server」に登録したユーザー名・パスワードで、端末ごとに送る。
 * 送信は端末の SIM から行われる（通信料は端末の料金プラン次第）。
 */
export function gatewaySmsProvider(baseUrl: string, accounts: { user: string; pass: string }[]): SmsProvider {
  const base = baseUrl.replace(/\/$/, "");
  const auth = (key: string) => {
    const a = accounts[Number(key) - 1];
    return a ? "Basic " + Buffer.from(`${a.user}:${a.pass}`).toString("base64") : null;
  };
  return {
    name: "smsgate",
    live: true,
    devices: () => accounts.map((_, i) => ({ key: String(i + 1), label: `端末${i + 1}` })),
    async send(deviceKey, phone, text) {
      const h = auth(deviceKey);
      if (!h) return { ok: false, errorCode: "no_device" };
      try {
        const res = await fetch(`${base}/message`, {
          method: "POST",
          headers: { authorization: h, "content-type": "application/json" },
          body: JSON.stringify({ textMessage: { text }, phoneNumbers: [phone] }),
          signal: AbortSignal.timeout(8000),
        });
        if (!res.ok) return { ok: false, errorCode: `http_${res.status}` };
        const body = (await res.json().catch(() => ({}))) as { id?: string };
        return { ok: true, messageId: body.id ?? null };
      } catch {
        return { ok: false, errorCode: "network" };
      }
    },
    async registerInbound(deviceKey, url) {
      const h = auth(deviceKey);
      if (!h) return false;
      try {
        // 同じ id で登録し直すと上書きされる（鍵を作り直したとき用）
        const res = await fetch(`${base}/webhooks`, {
          method: "POST",
          headers: { authorization: h, "content-type": "application/json" },
          body: JSON.stringify({ id: "jinzai-crm-inbound", url, event: "sms:received" }),
          signal: AbortSignal.timeout(8000),
        });
        return res.ok;
      } catch {
        return false;
      }
    },
  };
}
