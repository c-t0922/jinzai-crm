import { describe, expect, it } from "vitest";
import { buildDmEmail, personalize, replyUrls, senderReady } from "@/lib/dm-email";

const sender = { name: "テスト社", email: "dm@example.test", address: "東京都千代田区1-1", contact: "03-0000-0000" };

describe("DM メール", () => {
  it("姓を差し込み、無い場合は「お客」にする", () => {
    expect(personalize("{姓}様", "山田")).toBe("山田様");
    expect(personalize("{姓}様", null)).toBe("お客様");
  });

  it("特定電子メール法の表示事項（送信者名・住所・問い合わせ先・配信停止）を必ず含む", () => {
    const m = buildDmEmail({ subject: "ご案内", body: "{姓}様\n本文", lastName: "山田", sender, origin: "https://crm.example", token: "tok_ABCDEFGHIJKLMNOPQRSTU" });
    for (const part of [sender.name, sender.address, sender.contact, "配信停止", "https://crm.example/r/tok_ABCDEFGHIJKLMNOPQRSTU?a=stop"]) {
      expect(m.text).toContain(part);
    }
    expect(m.html).toContain("こちらから配信停止");
    expect(m.unsubscribeUrl).toBe("https://crm.example/r/tok_ABCDEFGHIJKLMNOPQRSTU/unsubscribe");
  });

  it("本文の HTML はエスケープする", () => {
    const m = buildDmEmail({ subject: "x", body: "<script>alert(1)</script>", lastName: null, sender, origin: "https://a", token: "t".repeat(24) });
    expect(m.html).not.toContain("<script>");
    expect(m.html).toContain("&lt;script&gt;");
  });

  it("件名の改行は除く（ヘッダーインジェクション対策）", () => {
    const m = buildDmEmail({ subject: "a\r\nBcc: x@example.test", body: "b", lastName: null, sender, origin: "https://a", token: "t".repeat(24) });
    expect(m.subject).not.toMatch(/[\r\n]/);
  });

  it("送信者情報が欠けていれば送信不可", () => {
    expect(senderReady(sender)).toBe(true);
    expect(senderReady({ ...sender, address: " " })).toBe(false);
    expect(senderReady(null)).toBe(false);
  });

  it("リンクの末尾スラッシュを正規化する", () => {
    expect(replyUrls("https://a/", "tok").reply).toBe("https://a/r/tok");
  });
});
