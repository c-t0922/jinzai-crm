import { describe, expect, it } from "vitest";
import {
  DEFAULT_SCOUT_SETTINGS, OPT_OUT_NOTICE, buildScoutSms, buildVoicemailSms, normalizeScoutSettings, pacePerTick, plannedCount,
  regionOf, scoutSettingsSchema, smsCost, targetingToFilter, voicemailCallerName, EMPTY_TARGETING,
} from "@/lib/scout";

// 朝のスカウトSMS（P1-SCOUT-01〜06）の純粋な関数。実在の個人情報は使わない（架空の姓のみ）
describe("スカウトSMSの文面", () => {
  const base = { lastName: "長谷川", origin: "https://crm.example.test", token: "AbCdEfGhIj", senderName: "株式会社テスト" };
  it("{姓}・{URL} を置き換え、停止の案内と送信者名を付ける", () => {
    const t = buildScoutSms({ ...base, body: "{姓}様\n年収UPのご提案です。\n{URL}" });
    expect(t).toContain("長谷川様");
    expect(t).toContain("https://crm.example.test/r/AbCdEfGhIj");
    expect(t).not.toContain("{URL}");
    expect(t).toContain(OPT_OUT_NOTICE);
    expect(t.trim().endsWith("株式会社テスト")).toBe(true);
  });
  it("{URL} が無い文面でもリンクを必ず付ける", () => {
    expect(buildScoutSms({ ...base, body: "{姓}様 ご案内です" })).toContain("/r/AbCdEfGhIj");
  });
  it("姓が無いときは「お客様」", () => {
    expect(buildScoutSms({ ...base, lastName: null, body: "{姓}様 {URL}" })).toContain("お客様");
  });
  it("送信者名が本文にあれば二重に付けない", () => {
    const t = buildScoutSms({ ...base, body: "{姓}様 株式会社テストです {URL}" });
    expect(t.split("株式会社テスト").length - 1).toBe(1);
  });
  it("留守電SMSはリンクなし・担当者名入り", () => {
    const t = buildVoicemailSms({ body: "{姓}様\n{担当者}です。先ほどお電話しました。{URL}", lastName: "長谷川", callerName: "千葉", senderName: "株式会社テスト" });
    expect(t).toContain("千葉です");
    expect(t).not.toContain("/r/");
    expect(t).toContain(OPT_OUT_NOTICE);
  });
  it("通数と費用の目安（70文字で1通）", () => {
    expect(smsCost("あ".repeat(70), 6)).toMatchObject({ segments: 1, yen: 6 });
    expect(smsCost("あ".repeat(71), 6).segments).toBe(2);
  });
});

describe("留守電SMSの名乗り（西島さん以外が西島と名乗らない）", () => {
  it("架電した人の名前を使う", () => {
    expect(voicemailCallerName({ useCallerName: true, fixedName: "西島", callerFullName: "千葉 太郎" })).toBe("千葉");
  });
  it("決まった名前：本人なら名前のまま、別の人なら代理と書く", () => {
    expect(voicemailCallerName({ useCallerName: false, fixedName: "西島", callerFullName: "西島 花子" })).toBe("西島");
    expect(voicemailCallerName({ useCallerName: false, fixedName: "西島", callerFullName: "千葉 太郎" })).toBe("千葉（西島の代理）");
  });
});

describe("配信のペース・件数", () => {
  it("終了時刻までに均等に送る（1分あたり最大10件）", () => {
    expect(pacePerTick(150, 120, 0)).toBe(2);
    expect(pacePerTick(150, 5, 0)).toBe(10);
    expect(pacePerTick(0, 60, 0)).toBe(0);
    expect(pacePerTick(3, 60, 0)).toBe(1);
  });
  it("間隔を指定したときはその速さ", () => {
    expect(pacePerTick(150, 120, 30)).toBe(2);
    expect(pacePerTick(150, 120, 120)).toBe(1);
  });
  it("曜日と予約配信（特定日の件数・休み）", () => {
    const s = { weekdays: [1, 2, 3, 4, 5], daily_count: 150, overrides: [{ date: "2026-12-18", count: 0 }, { date: "2026-12-19", count: 50 }] };
    expect(plannedCount(s, "2026-12-17", 4)).toBe(150);
    expect(plannedCount(s, "2026-12-18", 5)).toBe(0);
    expect(plannedCount(s, "2026-12-19", 6)).toBe(50);
    expect(plannedCount(s, "2026-12-20", 7)).toBe(0);
  });
});

describe("設定", () => {
  it("初期値は自動配信オフ・7〜9時・150件", () => {
    expect(DEFAULT_SCOUT_SETTINGS).toMatchObject({ enabled: false, start: "07:00", end: "09:00", daily_count: 150 });
  });
  it("壊れた値・古い値は初期値で補う", () => {
    const s = normalizeScoutSettings({ daily_count: 300, voicemail: { sender_name: "西島" } });
    expect(s.daily_count).toBe(300);
    expect(s.voicemail.enabled).toBe(DEFAULT_SCOUT_SETTINGS.voicemail.enabled);
    expect(normalizeScoutSettings(null).enabled).toBe(false);
  });
  it("開始は終了より前でなければ保存できない", () => {
    expect(scoutSettingsSchema.safeParse({ ...DEFAULT_SCOUT_SETTINGS, start: "09:00", end: "07:00" }).success).toBe(false);
  });
  it("抽出条件 → 架電リストと同じ条件式（ローン・資産は条件にできない）", () => {
    expect(targetingToFilter(EMPTY_TARGETING)).toBeNull();
    const f = targetingToFilter({ ...EMPTY_TARGETING, prefs: ["東京都"], ageMin: 25, income: ["400_600"] });
    expect(f?.rules.map((r) => "field" in r ? r.field : "")).toEqual(["area_pref", "age", "income_band"]);
    expect(regionOf("大阪府")?.label).toBe("関西");
  });
});
