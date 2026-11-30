import type { KintoneField, KintoneRecord } from "@/lib/import/kintone";

/**
 * kintone からの読み取り専用インターフェース。
 * 追加・更新・削除のメソッドは定義しない（社長の書面承認があるまで kintone への書き込みは実装しない）。
 */
export interface KintoneReader {
  readonly mode: "mock" | "live";
  readonly appId: string;
  /** 取り込みに使えるフィールドと、取り込まないフィールド名 */
  getFields(): Promise<{ fields: KintoneField[]; blocked: string[] }>;
  /** $id が afterId より大きいレコードの件数 */
  count(afterId: number): Promise<number>;
  /** $id の昇順で afterId より後ろを最大 limit 件（500 まで）。codes のフィールドだけ取得する */
  getRecords(afterId: number, codes: string[], limit: number): Promise<KintoneRecord[]>;
}

/** kintone の応答エラー（本文にはエラーコードのみ。個人情報は含めない） */
export class KintoneError extends Error {
  constructor(public readonly status: number, public readonly code: string) {
    super(`KINTONE_${status}_${code}`);
  }
}
