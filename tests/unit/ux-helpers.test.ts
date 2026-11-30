import { describe, expect, it } from "vitest";
import { deltaOf, paceOf } from "@/lib/pace";
import { recallPresets } from "@/lib/datetime-local";

describe("月間目標のペース（ホーム）", () => {
  it("目標未設定は未計測（null）", () => expect(paceOf(5, null, { total: 20, elapsed: 10 })).toBeNull());
  it("営業日の経過割合で目安を出し、残りは今日を含む残り営業日で割る", () => {
    const p = paceOf(18, 40, { total: 20, elapsed: 10 })!;
    expect(p.expected).toBe(20);
    expect(p.diff).toBe(-2);
    expect(p.remaining).toBe(22);
    expect(p.remainingDays).toBe(11);
    expect(p.perDay).toBe(2);
    expect(p.achieved).toBe(false);
  });
  it("最終営業日でも 0 で割らない／達成済みを判定", () => {
    expect(paceOf(10, 40, { total: 20, elapsed: 20 })!.perDay).toBe(30);
    expect(paceOf(45, 40, { total: 20, elapsed: 15 })!.achieved).toBe(true);
  });
  it("比較の差分：比較対象 0 のときは率を出さない", () => {
    expect(deltaOf(5, 0)).toEqual({ diff: 5, rate: null });
    expect(deltaOf(6, 4)).toEqual({ diff: 2, rate: 0.5 });
  });
});

describe("再架電日時の候補", () => {
  const jst = (s: string) => new Date(`${s}+09:00`);
  it("午前中：1時間後・今日18時・明日の候補が出る", () => {
    const keys = recallPresets(jst("2026-12-01T10:30:00")).map((p) => p.key);
    expect(keys).toEqual(["1h", "today18", "tmr10", "tmr15", "tmr19", "3d", "1w"]);
    const v = Object.fromEntries(recallPresets(jst("2026-12-01T10:30:00")).map((p) => [p.key, p.value]));
    expect(v["1h"]).toBe("2026-12-01T11:30");
    expect(v.today18).toBe("2026-12-01T18:00");
    expect(v.tmr10).toBe("2026-12-02T10:00");
    expect(v["1w"]).toBe("2026-12-08T10:00");
  });
  it("架電可能時間帯の外になる候補は出さない（19:30 なら 1時間後・今日18時は無し）", () => {
    const keys = recallPresets(jst("2026-12-01T19:30:00")).map((p) => p.key);
    expect(keys).not.toContain("1h");
    expect(keys).not.toContain("today18");
  });
  it("時間帯の設定に合わせる（18時まで）", () => {
    const keys = recallPresets(jst("2026-12-01T09:00:00"), { start: "10:00", end: "18:00" }).map((p) => p.key);
    expect(keys).not.toContain("tmr19");
    expect(keys).not.toContain("today18");
  });
});
