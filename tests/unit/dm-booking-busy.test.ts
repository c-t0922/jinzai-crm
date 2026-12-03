import { describe, expect, it } from "vitest";
import { freeSlots, overlapsBusy } from "@/lib/dm-booking";

// 担当者の予定と重なる枠を除く（P2-DM-15）。時刻は日本時間 12/7（月）
const at = (hm: string) => new Date(`2026-12-07T${hm}:00+09:00`).toISOString();
const days = [{ date: "2026-12-07", slots: ["10:00", "11:00", "12:00", "13:00", "14:00"].map((h) => ({ at: at(h), ok: true, left: 2 })) }];

describe("overlapsBusy", () => {
  it("面談（30 分）の間に 1 分でも予定があれば埋まっている", () => {
    expect(overlapsBusy(at("10:00"), [{ start: at("10:29"), end: at("11:00") }])).toBe(true);
    expect(overlapsBusy(at("10:00"), [{ start: at("09:30"), end: at("10:01") }])).toBe(true);
  });
  it("面談が終わる時刻ちょうどから始まる予定・開始ちょうどに終わる予定は重ならない", () => {
    expect(overlapsBusy(at("10:00"), [{ start: at("10:30"), end: at("11:00") }])).toBe(false);
    expect(overlapsBusy(at("10:00"), [{ start: at("09:00"), end: at("10:00") }])).toBe(false);
  });
});

describe("freeSlots", () => {
  it("予定と重なる時間だけを除き、空いている時間を残す", () => {
    const r = freeSlots(days, [{ start: at("11:15"), end: at("12:30") }]);
    expect(r[0].slots.map((s) => s.at)).toEqual([at("10:00"), at("13:00"), at("14:00")]);
  });
  it("終日の予定で枠が全部埋まった日も日付は残す（満席と表示する）", () => {
    const r = freeSlots(days, [{ start: "2026-12-06T15:00:00Z", end: "2026-12-07T15:00:00Z" }]);
    expect(r).toHaveLength(1);
    expect(r[0].slots).toEqual([]);
  });
  it("予定がなければそのまま", () => {
    expect(freeSlots(days, [])).toBe(days);
  });
});
