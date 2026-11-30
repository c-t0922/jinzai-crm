import "server-only";
import { createLiveKintoneReader, readKintoneConfig } from "./live";
import { createMockKintoneReader } from "./mock";
import type { KintoneReader } from "./types";

/**
 * KINTONE_MODE: mock（架空データ・開発用）| live（読み取り専用で本番 kintone を読む）。
 * 本番で未設定・設定不足なら null（実データとの取り違えを防ぐため、本番でモックは使わない）。
 */
export function getKintoneReader(): KintoneReader | null {
  const mode = process.env.KINTONE_MODE ?? (process.env.NODE_ENV === "production" ? "live" : "mock");
  if (mode === "live") {
    const cfg = readKintoneConfig();
    return cfg ? createLiveKintoneReader(cfg) : null;
  }
  // 本番環境では架空データを取り込まない
  return mode === "mock" && process.env.NODE_ENV !== "production" ? createMockKintoneReader() : null;
}

export { KintoneError, type KintoneReader } from "./types";
