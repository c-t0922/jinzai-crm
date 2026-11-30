import type { FilterNode } from "@/lib/filter-schema";

/**
 * 架電リストの区分（都道府県 → 雇用形態 → 年齢）。社長指示 2026-11-30（P2-CL-01）。
 * DB 側 cl_segment_counts と同じ切り方にすること。
 */
export const EMP_GROUPS = [
  { key: "F", label: "正社員", values: ["full_time"] },
  { key: "S", label: "自営業", values: ["self_employed"] },
  { key: "P", label: "パート・アルバイト", values: ["part_time"] },
  { key: "D", label: "派遣・契約", values: ["dispatch", "contract"] },
  { key: "O", label: "主婦・その他・不明", values: ["homemaker", "executive", "civil_servant", "student", "unemployed", "other", "unknown"] },
] as const;

export const AGE_GROUPS = [
  { key: "2", label: "〜20代", min: null, max: 29 },
  { key: "3", label: "30代", min: 30, max: 39 },
  { key: "4", label: "40代", min: 40, max: 49 },
  { key: "5", label: "50代以上", min: 50, max: null },
  { key: "X", label: "年齢不明", min: null, max: null },
] as const;

export type EmpKey = (typeof EMP_GROUPS)[number]["key"];
export type AgeKey = (typeof AGE_GROUPS)[number]["key"];
export const UNKNOWN_PREF = "不明";

/** 例：「東京都｜正社員｜30代」 */
export function segmentName(pref: string, emp: EmpKey, age: AgeKey): string {
  const e = EMP_GROUPS.find((g) => g.key === emp)!;
  const a = AGE_GROUPS.find((g) => g.key === age)!;
  return `${pref === UNKNOWN_PREF ? "都道府県不明" : pref}｜${e.label}｜${a.label}`;
}

/** 区分を架電リストの条件（条件ビルダーと同じ形式）に変換する */
export function segmentFilter(pref: string, emp: EmpKey, age: AgeKey): FilterNode {
  const e = EMP_GROUPS.find((g) => g.key === emp)!;
  const a = AGE_GROUPS.find((g) => g.key === age)!;
  const rules: FilterNode["rules"] = [
    pref === UNKNOWN_PREF ? { field: "area_pref", operator: "is_null", value: null } : { field: "area_pref", operator: "in", value: [pref] },
    { field: "employment", operator: "in", value: [...e.values] },
  ];
  if (a.key === "X") rules.push({ field: "age", operator: "is_null", value: null });
  else {
    if (a.min !== null) rules.push({ field: "age", operator: "gte", value: String(a.min) });
    if (a.max !== null) rules.push({ field: "age", operator: "lte", value: String(a.max) });
  }
  return { op: "and", rules };
}

/** 年収の帯（本人申告。docs/13 E12）＋不明。架電リストの年収ボタン用（P2-CL-05） */
export const INCOME_OPTIONS: [string, string][] = [
  ["u100", "100万未満"], ["100", "100万台"], ["200", "200万台"], ["300", "300万台"], ["400", "400万台"], ["500plus", "500万以上"], ["unknown", "不明"],
];
const INCOME_KEYS = new Set(INCOME_OPTIONS.map(([k]) => k));

/** URL の ?income=300,400 を帯の配列に（不正な値は捨てる）。指定なしは null＝すべて */
export function parseIncome(v: string | string[] | undefined | null): string[] | null {
  const s = Array.isArray(v) ? v.join(",") : v ?? "";
  const keys = [...new Set(s.split(",").map((x) => x.trim()).filter((x) => INCOME_KEYS.has(x)))];
  return keys.length ? keys : null;
}

/** 帯を 1 つ押したときの新しい選択（押したものを追加／外す）。全部外れたら null＝すべて */
export function toggleIncome(cur: string[] | null, key: string | null): string[] | null {
  if (key === null) return null;
  const set = new Set(cur ?? []);
  if (set.has(key)) set.delete(key);
  else set.add(key);
  const out = INCOME_OPTIONS.map(([k]) => k).filter((k) => set.has(k));
  return out.length ? out : null;
}
