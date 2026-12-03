import { describe, expect, it } from "vitest";
import { defaultSendCount, dmProgress } from "@/lib/dm-progress";
import { describeFilter } from "@/lib/filter-fields";

const base = { status: "ready", targetCount: 3000, queued: 3000, sending: 0, sent: 0, failed: 0, failedRetryable: 0, skipped: 0 };

// 社長の受け入れ条件（P2-DM-14）
describe("DM 配信の進み具合", () => {
  it("送る前は 残り＝対象者数・未配信", () => {
    expect(dmProgress(base)).toMatchObject({ target: 3000, sent: 0, remaining: 3000, state: "not_started" });
  });
  it("100 人送ると 残り 2,900", () => {
    expect(dmProgress({ ...base, queued: 2900, sent: 100 })).toMatchObject({ sent: 100, remaining: 2900, state: "sending" });
  });
  it("さらに 500 人で 配信済み 600・残り 2,400", () => {
    expect(dmProgress({ ...base, queued: 2400, sent: 600 })).toMatchObject({ sent: 600, remaining: 2400 });
  });
  it("失敗した人は配信済みに数えず、再送できるので残りに含める", () => {
    expect(dmProgress({ ...base, queued: 2395, sent: 600, failed: 5, failedRetryable: 5 })).toMatchObject({ sent: 600, failed: 5, remaining: 2400 });
  });
  it("送れない人（除外・結果不明）は残りから除く", () => {
    expect(dmProgress({ ...base, queued: 0, sent: 2990, skipped: 8, failed: 2, failedRetryable: 0, status: "done" })).toMatchObject({ remaining: 0, unsendable: 10, state: "done" });
  });
  it("全員に送ると 残り 0・配信完了", () => {
    expect(dmProgress({ ...base, queued: 0, sent: 3000, status: "done" })).toMatchObject({ remaining: 0, rate: 1, state: "done" });
  });
  it("対象 0 人は進み具合を未計測（null）にする", () => {
    expect(dmProgress({ ...base, targetCount: 0, queued: 0, status: "done" }).rate).toBeNull();
  });
  it("今回送信する人数の初期値は 未送信と今日の残りの小さいほう", () => {
    expect(defaultSendCount(2900, 200)).toBe(200);
    expect(defaultSendCount(50, 200)).toBe(50);
    expect(defaultSendCount(0, 200)).toBe(0);
  });
});

describe("絞り込み条件の表示", () => {
  it("地域・年代を日本語で並べる", () => {
    expect(describeFilter({ op: "and", rules: [
      { field: "area_pref", operator: "in", value: ["東京都"] },
      { field: "age", operator: "gte", value: "30" },
      { field: "age", operator: "lte", value: "39" },
      { field: "income_band", operator: "in", value: [] },
    ] })).toEqual(["居住エリア（都道府県）：東京都", "年齢（概算）：30歳 以上", "年齢（概算）：39歳 以下"]);
  });
  it("条件なしは空", () => {
    expect(describeFilter({})).toEqual([]);
    expect(describeFilter(null)).toEqual([]);
  });
});
