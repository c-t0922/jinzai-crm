import { describe, expect, it } from "vitest";
import { KPI_SHEET_COLUMNS, KPI_SHEET_KEY_RE, kpiSheetScript } from "@/lib/kpi-sheet";

describe("KPI のスプレッドシート書き出し（P2-KPI-01）", () => {
  const key = "a".repeat(43);
  const script = kpiSheetScript("https://crm.example.test/api/webhooks/kpi-sheet", key);

  it("URL と合言葉を埋め込んだコードを作る", () => {
    expect(script).toContain("const CRM_URL = 'https://crm.example.test/api/webhooks/kpi-sheet';");
    expect(script).toContain(`const KEY = '${key}';`);
  });

  it("毎晩の自動実行（日本時間 1 時台）を登録する setup がある", () => {
    expect(script).toContain("function setup()");
    expect(script).toContain(".atHour(1).inTimezone(TZ)");
  });

  it("全項目の列を持ち、分母 0 は「—」で表示する", () => {
    for (const c of KPI_SHEET_COLUMNS) expect(script).toContain(`['${c.key}', '${c.label}']`);
    expect(script).toMatch(/return den \? .* : '—';/);
  });

  it("個人情報の項目名を含まない", () => {
    for (const w of ["name", "phone", "email", "contactId", "full_name"]) expect(script.includes(`'${w}'`)).toBe(false);
  });

  it("合言葉の形式（発行する 32 バイトの base64url は 43 文字）", () => {
    expect(KPI_SHEET_KEY_RE.test(key)).toBe(true);
    expect(KPI_SHEET_KEY_RE.test("short")).toBe(false);
    expect(KPI_SHEET_KEY_RE.test("a".repeat(42) + "'")).toBe(false);
  });

  it("生成したコードは JavaScript として正しい", () => {
    expect(() => new Function(script)).not.toThrow();
  });
});
