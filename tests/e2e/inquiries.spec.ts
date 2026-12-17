import { createHash, randomBytes } from "node:crypto";
import { expect, test } from "@playwright/test";
import { login, sql } from "./helpers";

/**
 * P4-01・02・07・08 業務シナリオ：外部サイト（Codex 側）から問い合わせが届く → 新規反響に出る → 担当して初回対応を記録 →
 * 経路別 KPI に ChatGPT 経由として数えられる。架空データのみ。
 */
const key = `iegao_live_${randomBytes(32).toString("base64url")}`;
const run = Date.now().toString(36);

test.beforeAll(async () => {
  await sql(
    "insert into inquiry_api_keys(label, environment, key_prefix, key_hash) values ('e2e', 'live', $1, $2)",
    [key.slice(0, 16), createHash("sha256").update(key).digest("hex")],
  );
});
test.afterAll(async () => {
  await sql("update inquiry_api_keys set revoked_at = now() where label = 'e2e' and revoked_at is null");
});

const payload = (eventId: string, referrerUrl: string | null) => ({
  schemaVersion: "1",
  eventId,
  sourceSite: "iegao-career-web",
  submittedAt: new Date().toISOString(),
  customer: { name: `架空 E2E${run}`, phone: "090-0000-0099", email: `e2e-${run}@example.test`, age: 26, consultation: "年収を上げたい（E2E）", preferredContactMethod: "phone", preferredContactTime: "平日19時以降" },
  consent: { privacyPolicyAgreed: true, contactAgreed: true, privacyPolicyVersion: "2026-12" },
  marketing: { firstTouch: { at: new Date().toISOString(), landingUrl: "https://career.example.test/articles/e2e", referrerUrl }, articleId: `e2e-${run}`, articleTitle: "E2E 記事" },
});

test("外部サイトの問い合わせを受け取り、新規反響で対応し、経路別 KPI に出る", async ({ page, request }) => {
  const eventId = `evt-e2e-${run}`;
  const body = payload(eventId, "https://chatgpt.com/");
  const res = await request.post("/api/webhooks/inquiries", { headers: { authorization: `Bearer ${key}` }, data: body });
  expect(res.status()).toBe(201);
  const { inquiryId } = await res.json();
  // 同じ本文の再送は二重にならない（200）。同じ eventId で中身が違えば 409
  const again = await request.post("/api/webhooks/inquiries", { headers: { authorization: `Bearer ${key}` }, data: body });
  expect(again.status()).toBe(200);
  const changed = await request.post("/api/webhooks/inquiries", { headers: { authorization: `Bearer ${key}` }, data: { ...body, submittedAt: new Date(Date.now() + 1000).toISOString() } });
  expect(changed.status()).toBe(409);
  expect((await sql("select count(*)::int n from web_inquiries where event_id = $1", [eventId]))[0]).toEqual({ n: 1 });

  await login(page, "admin@example.test", "/inquiries?tab=all");
  const row = page.getByTestId("inquiry-row").filter({ hasText: `E2E${run}` });
  await expect(row).toBeVisible();
  await expect(row).toContainText("ChatGPT");
  await expect(page.getByTestId("inquiry-alert")).toBeVisible();

  await page.goto(`/inquiries/${inquiryId}`);
  await expect(page.getByText("年収を上げたい（E2E）")).toBeVisible();
  await page.getByRole("button", { name: "担当する" }).click();
  await expect(page.getByText("担当になりました")).toBeVisible();
  await page.getByRole("button", { name: "連絡した（初回対応）" }).click();
  await expect(page.getByText("初回対応を記録しました")).toBeVisible();
  const [w] = await sql<{ status: string; responded: boolean }>("select status, first_response_at is not null responded from web_inquiries where id = $1", [inquiryId]);
  expect(w).toEqual({ status: "contacted", responded: true });

  await page.goto("/analytics/channels?group=page");
  await expect(page.getByTestId("kpi-by-page")).toContainText("E2E 記事");
  await page.goto("/analytics/channels");
  await expect(page.getByTestId("kpi-by-channel").getByRole("row").filter({ hasText: "ChatGPT" })).toBeVisible();
});

test("鍵の無い・ブラウザからの送信は受け付けない", async ({ request }) => {
  expect((await request.post("/api/webhooks/inquiries", { data: payload(`evt-e2e-nokey-${run}`, null) })).status()).toBe(401);
  const fromBrowser = await request.post("/api/webhooks/inquiries", {
    headers: { authorization: `Bearer ${key}`, origin: "https://career.example.test" }, data: payload(`evt-e2e-origin-${run}`, null),
  });
  expect(fromBrowser.status()).toBe(403);
});
