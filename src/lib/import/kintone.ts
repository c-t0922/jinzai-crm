/**
 * kintone REST API のレコードを、CSV 取り込みと同じ形（列名＋文字列の行）に変換する純粋関数。
 * 個人情報を含むため、ここでログ出力はしない。
 */
import { isBlockedColumn } from "./normalize";

/** kintone のフィールド（取り込みに使えるものだけ） */
export type KintoneField = { code: string; label: string; type: string; options?: string[] };

/** kintone API が返すフィールド値（必要な形だけ） */
export type KintoneValue = { type?: string; value: unknown };
export type KintoneRecord = Record<string, KintoneValue>;

/** 取り込みに使える型（表・ユーザー選択・添付ファイル等は使わない） */
export const ALLOWED_TYPES = new Set([
  "__ID__", "RECORD_NUMBER", "SINGLE_LINE_TEXT", "NUMBER", "CALC", "RADIO_BUTTON", "DROP_DOWN", "CHECK_BOX",
  "MULTI_SELECT", "DATE", "DATETIME", "LINK", "CREATED_TIME", "UPDATED_TIME",
]);

/** kintone のレコードID。取得順（$id の昇順）と再開位置に使う */
export const ID_FIELD: KintoneField = { code: "$id", label: "$id（レコードID）", type: "__ID__" };

/** フィールド名・コードのどちらかに住宅ローン・借入・資産等の語を含むものは取り込まない（取得もしない） */
export function isBlockedField(f: Pick<KintoneField, "code" | "label">) {
  return isBlockedColumn(f.label) || isBlockedColumn(f.code);
}

type FormProp = { type?: unknown; code?: unknown; label?: unknown; options?: unknown };

/** /k/v1/app/form/fields.json の properties → 使えるフィールドと、取り込まないフィールド名 */
export function pickFields(properties: Record<string, FormProp>): { fields: KintoneField[]; blocked: string[] } {
  const fields: KintoneField[] = [ID_FIELD];
  const blocked: string[] = [];
  for (const p of Object.values(properties)) {
    const type = String(p.type ?? ""), code = String(p.code ?? ""), label = String(p.label ?? code);
    if (!code || !ALLOWED_TYPES.has(type)) continue;
    if (isBlockedField({ code, label })) {
      blocked.push(label);
      continue;
    }
    const options = p.options && typeof p.options === "object"
      ? Object.values(p.options as Record<string, { label?: unknown; index?: unknown }>)
        .sort((a, b) => Number(a.index ?? 0) - Number(b.index ?? 0)).map((o) => String(o.label ?? ""))
      : undefined;
    fields.push({ code, label, type, ...(options ? { options } : {}) });
  }
  return { fields, blocked };
}

/** 一覧取得 API を使えない（フォーム設定を読めない）場合、レコード 1 件の項目から推定する */
export function fieldsFromRecord(rec: KintoneRecord): { fields: KintoneField[]; blocked: string[] } {
  const props: Record<string, FormProp> = {};
  for (const [code, v] of Object.entries(rec)) if (code !== "$id") props[code] = { code, label: code, type: v.type };
  return pickFields(props);
}

/** UTC の ISO 日時 → JST の「YYYY-MM-DD HH:mm」（parseDateJst が JST として読む形） */
export function isoToJst(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const d = new Date(t + 9 * 3600_000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

/** フィールド値 → 文字列 */
export function valueToString(v: KintoneValue | undefined): string {
  if (!v || v.value === null || v.value === undefined) return "";
  const { type, value } = v;
  if (type === "DATETIME" || type === "CREATED_TIME" || type === "UPDATED_TIME") return typeof value === "string" && value ? isoToJst(value) : "";
  if (Array.isArray(value)) return value.filter((x) => typeof x === "string").join(",");
  if (typeof value === "string" || typeof value === "number") return String(value);
  return "";
}

/** レコード群 → 列（フィールドコード順）の文字列配列 */
export function recordsToRows(records: KintoneRecord[], codes: string[]): string[][] {
  return records.map((r) => codes.map((c) => valueToString(r[c])));
}

/** 取得クエリ（$id の昇順で afterId より後ろを limit 件）。offset を使わないので 1 万件を超えても遅くならない */
export function pageQuery(afterId: number, limit: number) {
  const n = Math.max(0, Math.floor(afterId));
  const l = Math.min(500, Math.max(1, Math.floor(limit)));
  return `$id > ${n} order by $id asc limit ${l}`;
}

/** 最後のレコードの $id（次の取得・再開位置） */
export function lastIdOf(records: KintoneRecord[]): number | null {
  let max: number | null = null;
  for (const r of records) {
    const n = Number(r.$id?.value);
    if (Number.isFinite(n) && (max === null || n > max)) max = n;
  }
  return max;
}
