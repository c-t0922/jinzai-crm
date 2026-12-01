import { describe, expect, it } from "vitest";
import { buildMeetEmail, buildMeetSms, fmtSlotJst } from "@/lib/dm-meet";

const n = { lastName: "山田", slot: "2026-12-03T05:00:00Z", meetUrl: "https://meet.google.com/abc-defg-hij", senderName: "テスト株式会社" };

describe("Meet の案内（P2-DM-08）", () => {
  it("日時は日本時間で表示する", () => {
    expect(fmtSlotJst(n.slot)).toBe("12月3日（木）14:00");
  });
  it("SMS は宛名・日時・URL・送信者名を入れる", () => {
    const t = buildMeetSms(n);
    expect(t).toContain("山田様");
    expect(t).toContain("12月3日（木）14:00");
    expect(t).toContain(n.meetUrl);
    expect(t.endsWith("テスト株式会社")).toBe(true);
    expect(buildMeetSms({ ...n, test: true }).startsWith("【テスト】")).toBe(true);
  });
  it("メールは URL をエスケープして入れる", () => {
    const m = buildMeetEmail({ ...n, lastName: "<b>" });
    expect(m.subject).toContain("オンライン面談のURL");
    expect(m.html).toContain("&lt;b&gt;様");
    expect(m.text).toContain(n.meetUrl);
  });
});
