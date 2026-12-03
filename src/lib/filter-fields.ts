import { RESULT_LABEL } from "@/components/status";
import { DM_RESPONSE_LABEL } from "@/lib/dm-email";
import { DEBT_BANDS, EMPLOYMENT_TYPES, INCOME_BANDS, PREFS } from "@/lib/import/normalize";

export type FilterFieldDef = { label: string; ops: { op: string; label: string }[]; input: "date2" | "multi" | "number" | "days" | "none"; options?: [string, string][]; unit?: string };

/** 指示書 09 の絞り込み条件。住宅ローン審査・資産などの項目は存在しない。年収・借入額は社長判断で帯のみ（docs/13 E12・E13） */
export const FILTER_FIELD_DEFS: Record<string, FilterFieldDef> = {
  first_inquiry_at: { label: "問い合わせ時期", ops: [{ op: "between", label: "期間内" }], input: "date2" },
  area_pref: { label: "居住エリア（都道府県）", ops: [{ op: "in", label: "いずれか" }, { op: "not_in", label: "以外" }], input: "multi", options: PREFS.map((x) => [x, x]) },
  gender: { label: "性別", ops: [{ op: "in", label: "いずれか" }, { op: "not_in", label: "以外" }], input: "multi", options: [["male", "男性"], ["female", "女性"], ["other", "その他"], ["unknown", "不明"]] },
  age: { label: "年齢（概算）", ops: [{ op: "gte", label: "以上" }, { op: "lte", label: "以下" }, { op: "is_null", label: "不明" }], input: "number", unit: "歳" },
  debt_band: { label: "借入額（本人申告の帯）", ops: [{ op: "in", label: "いずれか" }, { op: "not_in", label: "以外" }], input: "multi", options: [...Object.entries(DEBT_BANDS), ["unknown", "不明"]] },
  employment: { label: "雇用形態（本人申告）", ops: [{ op: "in", label: "いずれか" }, { op: "not_in", label: "以外" }], input: "multi", options: [...Object.entries(EMPLOYMENT_TYPES), ["unknown", "不明"]] },
  income_band: { label: "年収（本人申告の帯）", ops: [{ op: "in", label: "いずれか" }, { op: "not_in", label: "以外" }], input: "multi", options: [...Object.entries(INCOME_BANDS), ["unknown", "不明"]] },
  primary_source: { label: "流入元", ops: [{ op: "in", label: "いずれか" }], input: "multi", options: [["kintone", "kintone（住宅）"], ["lp", "人材LP"], ["manual", "手動登録"]] },
  call_count: { label: "過去の架電回数", ops: [{ op: "eq", label: "＝" }, { op: "gte", label: "以上" }, { op: "lte", label: "以下" }], input: "number" },
  last_called_at: { label: "最終架電日時", ops: [{ op: "older_than_days", label: "N日以上前（未架電含む）" }, { op: "within_days", label: "N日以内" }, { op: "is_null", label: "架電なし" }], input: "days" },
  last_call_result: { label: "過去の架電結果", ops: [{ op: "in", label: "いずれか" }, { op: "not_in", label: "以外" }], input: "multi", options: Object.entries(RESULT_LABEL).filter(([k]) => k !== "not_called") },
  job_change_intent: { label: "本人申告の転職意向", ops: [{ op: "in", label: "いずれか" }], input: "multi", options: [["consult_wanted", "転職相談希望"], ["yes", "意向あり"], ["future", "将来検討"], ["no", "意向なし"]] },
  queue_state: { label: "対応状況", ops: [{ op: "in", label: "いずれか" }], input: "multi", options: [["new", "未対応"], ["recall", "再架電"]] },
  dm_response: { label: "DMの反応", ops: [{ op: "in", label: "いずれか" }, { op: "not_in", label: "以外" }], input: "multi", options: Object.entries(DM_RESPONSE_LABEL) },
  consent_status: { label: "利用許諾状況", ops: [{ op: "in", label: "いずれか" }], input: "multi", options: [["granted", "許諾済"], ["unknown", "未確認"]] },
};

type Node = { op?: string; rules?: unknown[]; field?: string; operator?: string; value?: unknown };

/** 条件の 1 行を日本語にする（例：「居住エリア（都道府県）：東京都・神奈川県」）。値の無い条件は null */
function describeRule(r: Node): string | null {
  const def = r.field ? FILTER_FIELD_DEFS[r.field] : undefined;
  const label = def?.label ?? r.field ?? "";
  const opLabel = def?.ops.find((o) => o.op === r.operator)?.label ?? "";
  const v = r.value;
  switch (r.operator) {
    case "in":
    case "not_in": {
      const vals = Array.isArray(v) ? v.map(String) : [];
      if (!vals.length) return null;
      const names = vals.map((x) => def?.options?.find(([k]) => k === x)?.[1] ?? x);
      const shown = names.length > 6 ? `${names.slice(0, 6).join("・")} ほか${names.length - 6}件` : names.join("・");
      return `${label}：${shown}${r.operator === "not_in" ? " 以外" : ""}`;
    }
    case "gte": case "lte": case "eq":
      return v === "" || v == null ? null : `${label}：${String(v)}${def?.unit ?? ""} ${opLabel}`;
    case "between": {
      const [a, b] = Array.isArray(v) ? v.map(String) : [];
      return a || b ? `${label}：${a || "…"} 〜 ${b || "…"}` : null;
    }
    case "older_than_days": return `${label}：${String(v)}日以上前`;
    case "within_days": return `${label}：${String(v)}日以内`;
    case "is_null": case "not_null": return `${label}：${opLabel}`;
    default: return `${label}`;
  }
}

/** 絞り込み条件（条件ビルダーの JSON）を、画面に出す短い日本語の箇条にする。条件なしは空配列 */
export function describeFilter(f: unknown): string[] {
  const n = (f ?? {}) as Node;
  if (Array.isArray(n.rules)) {
    const parts = n.rules.flatMap((r) => {
      const x = r as Node;
      if (Array.isArray(x.rules)) {
        const inner = describeFilter(x);
        return inner.length ? [inner.length > 1 ? `（${inner.join(x.op === "or" ? " または " : " かつ ")}）` : inner[0]] : [];
      }
      const d = describeRule(x);
      return d ? [d] : [];
    });
    return n.op === "or" && parts.length > 1 ? [parts.join(" または ")] : parts;
  }
  const d = n.field ? describeRule(n) : null;
  return d ? [d] : [];
}
