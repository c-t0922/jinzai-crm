import { describe, expect, it } from "vitest";
import { periodRange } from "@/features/scout/kpi-period";

describe("KPI の期間（日本時間・月曜はじまり）", () => {
  const today = "2026-12-17"; // 木曜
  it("今日・昨日", () => {
    expect(periodRange("today", today)).toEqual({ from: today, to: today });
    expect(periodRange("yesterday", today)).toEqual({ from: "2026-12-16", to: "2026-12-16" });
  });
  it("今週・先週", () => {
    expect(periodRange("this_week", today)).toEqual({ from: "2026-12-14", to: today });
    expect(periodRange("last_week", today)).toEqual({ from: "2026-12-07", to: "2026-12-13" });
  });
  it("今月・先月（年をまたぐ）", () => {
    expect(periodRange("this_month", today)).toEqual({ from: "2026-12-01", to: today });
    expect(periodRange("last_month", "2027-01-05")).toEqual({ from: "2026-12-01", to: "2026-12-31" });
  });
  it("期間指定：逆順は入れ替え、不正な日付は既定（30日）", () => {
    expect(periodRange("custom", today, { from: "2026-12-10", to: "2026-12-01" })).toEqual({ from: "2026-12-01", to: "2026-12-10" });
    expect(periodRange("custom", today, { from: "x" })).toEqual({ from: "2026-11-18", to: today });
  });
});
