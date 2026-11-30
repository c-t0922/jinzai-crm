import "server-only";
import { fieldsFromRecord, pageQuery, pickFields, type KintoneRecord } from "@/lib/import/kintone";
import { KintoneError, type KintoneReader } from "./types";

/**
 * kintone REST API（読み取り専用）。
 *  ・HTTP メソッドは GET 固定。この実装に POST / PUT / DELETE は存在しない（単体テストで検査）。
 *  ・API トークンには「レコード閲覧」だけを付与する運用。仮に書き込み要求が出ても kintone 側で拒否される。
 *  ・同時に 1 リクエストのみ（呼び出し側で直列実行）、1 回 500 件まで。
 */
const TIMEOUT_MS = 8000;

export type KintoneLiveConfig = { baseUrl: string; appId: string; apiToken: string; guestSpaceId?: string; basicAuth?: string };

export function readKintoneConfig(env: NodeJS.ProcessEnv = process.env): KintoneLiveConfig | null {
  const baseUrl = (env.KINTONE_BASE_URL ?? "").trim().replace(/\/+$/, "");
  const appId = (env.KINTONE_APP_ID ?? "").trim();
  const apiToken = (env.KINTONE_API_TOKEN ?? "").trim();
  if (!baseUrl || !appId || !apiToken) return null;
  if (!/^https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(baseUrl) || !/^\d+$/.test(appId)) return null;
  const guest = (env.KINTONE_GUEST_SPACE_ID ?? "").trim();
  return { baseUrl, appId, apiToken, guestSpaceId: /^\d+$/.test(guest) ? guest : undefined, basicAuth: env.KINTONE_BASIC_AUTH?.trim() || undefined };
}

export function createLiveKintoneReader(cfg: KintoneLiveConfig): KintoneReader {
  const prefix = cfg.guestSpaceId ? `/k/guest/${cfg.guestSpaceId}/v1` : "/k/v1";

  /** 唯一の通信関数。GET のみ。 */
  async function get<T>(path: string, params: URLSearchParams): Promise<T> {
    const headers: Record<string, string> = { "X-Cybozu-API-Token": cfg.apiToken };
    if (cfg.basicAuth) headers.Authorization = `Basic ${Buffer.from(cfg.basicAuth).toString("base64")}`;
    const res = await fetch(`${cfg.baseUrl}${prefix}${path}?${params.toString()}`, {
      method: "GET",
      headers,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) {
      let code = "UNKNOWN";
      try {
        const b = (await res.json()) as { code?: unknown };
        if (typeof b.code === "string") code = b.code.replace(/[^A-Z0-9_]/gi, "").slice(0, 20);
      } catch { /* 本文なし */ }
      throw new KintoneError(res.status, code);
    }
    return (await res.json()) as T;
  }

  return {
    mode: "live",
    appId: cfg.appId,
    async getFields() {
      try {
        const r = await get<{ properties: Record<string, { type?: unknown; code?: unknown; label?: unknown; options?: unknown }> }>(
          "/app/form/fields.json", new URLSearchParams({ app: cfg.appId }));
        return pickFields(r.properties ?? {});
      } catch (e) {
        // フォーム設定を読めないトークンの場合：レコード 1 件の項目コードから推定
        if (!(e instanceof KintoneError) || e.status !== 403) throw e;
        const r = await get<{ records: KintoneRecord[] }>("/records.json", new URLSearchParams({ app: cfg.appId, query: pageQuery(0, 1) }));
        return fieldsFromRecord(r.records[0] ?? {});
      }
    },
    async count(afterId) {
      const p = new URLSearchParams({ app: cfg.appId, query: pageQuery(afterId, 1), totalCount: "true" });
      p.append("fields[0]", "$id");
      const r = await get<{ totalCount: string | null }>("/records.json", p);
      return Number(r.totalCount ?? 0);
    },
    async getRecords(afterId, codes, limit) {
      const p = new URLSearchParams({ app: cfg.appId, query: pageQuery(afterId, limit) });
      [...new Set(["$id", ...codes])].forEach((c, i) => p.append(`fields[${i}]`, c));
      const r = await get<{ records: KintoneRecord[] }>("/records.json", p);
      return r.records ?? [];
    },
  };
}
