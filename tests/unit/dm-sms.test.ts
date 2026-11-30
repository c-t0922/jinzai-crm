import { describe, expect, it } from "vitest";
import { buildDmSms, smsSegments } from "@/lib/dm-sms";
import { parseAccounts } from "@/lib/sms-accounts";

describe("DM SMS", () => {
  it("送信者名・配信停止の方法・返信用リンクを必ず含む", () => {
    const t = buildDmSms({ body: "{姓}様 ご案内です", lastName: "山田", senderName: "テスト社", origin: "https://crm.example/", token: "tok_ABCDEFGHIJKLMNOPQRSTU" });
    expect(t.startsWith("山田様 ご案内です")).toBe(true);
    expect(t).toContain("https://crm.example/r/tok_ABCDEFGHIJKLMNOPQRSTU");
    expect(t).toContain("「停止」と返信");
    expect(t.endsWith("テスト社")).toBe(true);
  });

  it("日本語 70 文字を超えると分割通数を数える", () => {
    expect(smsSegments("あ".repeat(70))).toBe(1);
    expect(smsSegments("あ".repeat(71))).toBe(2);
    expect(smsSegments("あ".repeat(134))).toBe(2);
    expect(smsSegments("あ".repeat(135))).toBe(3);
  });

  it("端末のアカウント設定を読み取る（不正な形式は無視）", () => {
    expect(parseAccounts("u1:p:1, u2:p2,bad,:x")).toEqual([{ user: "u1", pass: "p:1" }, { user: "u2", pass: "p2" }]);
    expect(parseAccounts(undefined)).toEqual([]);
  });
});
