import { z } from "zod";

/** 条件ビルダーの形式（DB 側 compile_filter と同じ）。架電リスト・DM 配信で共通 */
export const FILTER_FIELDS = [
  "first_inquiry_at", "area_pref", "gender", "age", "income_band", "employment", "debt_band", "primary_source", "call_count",
  "last_called_at", "last_call_result", "job_change_intent", "queue_state", "consent_status", "is_suppressed", "callable",
  "assigned_user", "tags", "dm_response",
] as const;

export const ruleSchema: z.ZodType<unknown> = z.lazy(() =>
  z.union([
    z.object({ op: z.enum(["and", "or"]), rules: z.array(ruleSchema).max(30) }),
    z.object({
      field: z.enum(FILTER_FIELDS),
      operator: z.enum(["in", "not_in", "eq", "gte", "lte", "between", "older_than_days", "within_days", "is_null", "not_null", "contains_any"]),
      value: z.unknown(),
    }),
  ]),
);

export type FilterNode = { op: "and" | "or"; rules: (FilterNode | { field: string; operator: string; value: unknown })[] };
