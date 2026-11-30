/** kintone API 取り込み（架空 kintone＝KINTONE_MODE=mock、1,234 件を 500 件ずつ読み取り） */
import { expect, test } from "@playwright/test";
import { login, sql } from "./helpers";

test("管理者は kintone から読み取り専用で取り込め、ローン項目は候補にも出ない", async ({ page }) => {
  test.setTimeout(120_000);
  await login(page, "admin@example.test", "/admin/import");
  await page.getByTestId("kintone-connect").click();
  const info = page.getByTestId("kintone-info");
  await expect(info).toContainText("1,234");
  await expect(info).toContainText("住宅ローン審査結果"); // 読み取りもしない項目として表示
  await expect(page.locator("#kmap-phone1 option", { hasText: "住宅ローン審査結果" })).toHaveCount(0);
  await expect(page.locator("#kmap-fullName")).toHaveValue("氏名");
  await page.selectOption("#kconsent", { label: "人材事業の案内" });
  await page.getByLabel("同意 の扱い", { exact: true }).selectOption("granted");
  await page.getByLabel("不同意 の扱い").selectOption("denied");
  await page.fill("#kbasis", "E2E テスト用の架空の根拠");
  await page.getByTestId("kintone-preview").click();
  await expect(page.getByTestId("kintone-check")).toContainText("500");
  await expect(page.getByTestId("kintone-run")).toBeDisabled();
  await page.getByLabel("住宅ローン審査・借入・資産情報のフィールドを対応付けていないことを確認しました", { exact: false }).check();
  await page.getByTestId("kintone-run").click();
  await expect(page.getByTestId("kintone-result")).toContainText("取り込み結果", { timeout: 90_000 });
  await expect(page.getByTestId("kintone-result")).toContainText("1,234 / 1,234");

  const [c] = await sql<{ n: number }>("select count(*)::int n from contact_sources where source_app_id = 'mock'");
  expect(c.n).toBe(1234);
  const [j] = await sql<{ status: string; resume_after: string }>(
    "select status, resume_after::text from sync_jobs where source = 'kintone_api' order by created_at desc limit 1");
  expect(j).toEqual({ status: "completed", resume_after: "1234" });
  // 許諾の根拠つき・「同意」の顧客だけが許諾あり（id % 5 = 0 → 246 件）
  const [g] = await sql<{ n: number }>(`select count(*)::int n from contacts c join contact_sources s on s.contact_id = c.id
    where s.source_app_id = 'mock' and c.consent_status = 'granted'`);
  expect(g.n).toBe(246);
  await expect(page.getByRole("cell", { name: "kintone API" }).first()).toBeVisible();
});
