import { describe, expect, it } from "vitest";
import { AGE_GROUPS, EMP_GROUPS, parseIncome, segmentFilter, segmentName, toggleIncome } from "@/lib/call-list-segments";
import { EMPLOYMENT_TYPES } from "@/lib/import/normalize";
import { ruleSchema } from "@/lib/filter-schema";

describe("架電リストの区分", () => {
  it("雇用形態の区分は全ての雇用形態と不明をちょうど 1 回ずつ含む", () => {
    const all = EMP_GROUPS.flatMap((g) => [...g.values]).sort();
    expect(all).toEqual([...Object.keys(EMPLOYMENT_TYPES), "unknown"].sort());
  });

  it("年齢の区分は重ならない", () => {
    const ranged = AGE_GROUPS.filter((a) => a.key !== "X");
    for (let i = 1; i < ranged.length; i++) expect(ranged[i].min).toBe((ranged[i - 1].max ?? 0) + 1);
  });

  it("リスト名", () => {
    expect(segmentName("東京都", "F", "3")).toBe("東京都｜正社員｜30代");
    expect(segmentName("不明", "O", "X")).toBe("都道府県不明｜主婦・その他・不明｜年齢不明");
  });

  it("条件は条件ビルダーの形式として正しい", () => {
    const f = segmentFilter("大阪府", "D", "5");
    expect(() => ruleSchema.parse(f)).not.toThrow();
    expect(f.rules).toEqual([
      { field: "area_pref", operator: "in", value: ["大阪府"] },
      { field: "employment", operator: "in", value: ["dispatch", "contract"] },
      { field: "age", operator: "gte", value: "50" },
    ]);
    expect(segmentFilter("不明", "F", "X").rules).toEqual([
      { field: "area_pref", operator: "is_null", value: null },
      { field: "employment", operator: "in", value: ["full_time"] },
      { field: "age", operator: "is_null", value: null },
    ]);
    expect(segmentFilter("北海道", "F", "2").rules[2]).toEqual({ field: "age", operator: "lte", value: "29" });
  });
});

describe("年収ボタン", () => {
  it("URL の値を帯の配列にする", () => {
    expect(parseIncome(undefined)).toBeNull();
    expect(parseIncome("300,400,bad")).toEqual(["300", "400"]);
    expect(parseIncome("unknown")).toEqual(["unknown"]);
  });
  it("押すたびに追加・解除し、全部外れたらすべて", () => {
    expect(toggleIncome(null, "400")).toEqual(["400"]);
    expect(toggleIncome(["400"], "300")).toEqual(["300", "400"]);
    expect(toggleIncome(["400"], "400")).toBeNull();
    expect(toggleIncome(["400"], null)).toBeNull();
  });
});
