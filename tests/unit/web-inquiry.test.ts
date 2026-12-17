import { describe, expect, it } from "vitest";
import { bearerKey, parseWebInquiry, shortUrl, stableStringify, toDbPayload, unitCost, type WebInquiryInput } from "@/lib/web-inquiry";

// 架空のデータのみ（本番の個人情報は使わない）
const base = (): WebInquiryInput => ({
  schemaVersion: "1",
  eventId: "evt_0123456789",
  sourceSite: "iegao-career-web",
  submittedAt: "2026-12-17T10:15:00+09:00",
  customer: { name: "架空 太郎", phone: "090-0000-0000", preferredContactMethod: "phone" },
  consent: { privacyPolicyAgreed: true, contactAgreed: true, privacyPolicyVersion: "2026-12" },
  marketing: { firstTouch: { at: "2026-12-10T09:00:00+09:00", landingUrl: "https://example.com/lp", referrerUrl: "https://chatgpt.com/", utm: { source: "chatgpt.com" } } },
});

describe("Web 問い合わせの受信形式（shared/API_CONTRACT.md）", () => {
  it("必須項目がそろえば受け付け、電話番号は E.164 にして入力のままの番号は DB に渡さない", () => {
    const r = parseWebInquiry(base());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const p = toDbPayload(r.data);
    expect(p.customer.phoneE164).toBe("+819000000000");
    expect("phone" in p.customer).toBe(false);
    expect(p.formType).toBe("inquiry");
  });

  it("電話番号とメールが両方無い・読めない番号は形式エラー（値はエラーに含めない）", () => {
    const a = base();
    a.customer = { name: "架空 花子" };
    const r = parseWebInquiry(a);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.issues.map((i) => i.path)).toContain("customer.phone");
    const b = base();
    b.customer.phone = "12345";
    const r2 = parseWebInquiry(b);
    expect(r2.ok).toBe(false);
    if (!r2.ok) expect(JSON.stringify(r2.issues)).not.toContain("12345");
  });

  it("個人情報の取扱いに同意していない問い合わせは CONSENT_REQUIRED", () => {
    const a = base();
    a.consent.privacyPolicyAgreed = false;
    const r = parseWebInquiry(a);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.code).toBe("CONSENT_REQUIRED");
  });

  it("知らない項目・年収の金額（帯以外）は受け付けない", () => {
    const a = base() as Record<string, unknown>;
    a.unknownField = 1;
    expect(parseWebInquiry(a).ok).toBe(false);
    const b = base();
    (b.customer as Record<string, unknown>).currentIncomeBand = "4500000";
    expect(parseWebInquiry(b).ok).toBe(false);
    const c = base();
    c.customer.currentIncomeBand = "400";
    c.customer.desiredIncomeBand = "1000plus";
    expect(parseWebInquiry(c).ok).toBe(true);
  });

  it("参照元が空文字なら null（直接アクセスの判定用）、marketing を省略しても受け付ける", () => {
    const a = base();
    a.marketing = { firstTouch: { landingUrl: "https://example.com/", referrerUrl: "" } };
    const r = parseWebInquiry(a);
    expect(r.ok && r.data.marketing.firstTouch?.referrerUrl).toBe(null);
    const b = base();
    delete b.marketing;
    expect(parseWebInquiry(b).ok).toBe(true);
  });

  it("javascript: などの URL は受け付けない", () => {
    const a = base();
    a.marketing = { inquiryPageUrl: "javascript:alert(1)" };
    expect(parseWebInquiry(a).ok).toBe(false);
  });

  it("同じ中身ならキーの順番が違っても同じ文字列（再送の同一判定）", () => {
    expect(stableStringify({ b: 1, a: { d: [2, { y: 1, x: 2 }], c: null } })).toBe(stableStringify({ a: { c: null, d: [2, { x: 2, y: 1 }] }, b: 1 }));
    expect(stableStringify({ a: 1, b: undefined })).toBe(stableStringify({ a: 1 }));
  });

  it("Authorization ヘッダーから形式の正しいキーだけ取り出す", () => {
    const k = "iegao_test_" + "A".repeat(43);
    expect(bearerKey(`Bearer ${k}`)).toBe(k);
    expect(bearerKey(k)).toBe(null);
    expect(bearerKey("Bearer short")).toBe(null);
    expect(bearerKey(null)).toBe(null);
  });

  it("単価は費用が未入力・分母 0 なら未計測（null）", () => {
    expect(unitCost(null, 10)).toBe(null);
    expect(unitCost(100000, 0)).toBe(null);
    expect(unitCost(0, 5)).toBe(0);
    expect(unitCost(100000, 3)).toBe(33333);
  });

  it("URL の表示は短く", () => {
    expect(shortUrl("https://www.example.com/career/article-1?utm_source=x")).toBe("example.com/career/article-1");
    expect(shortUrl(null)).toBe(null);
  });
});
