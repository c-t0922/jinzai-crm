import { expect, test } from "@playwright/test";
import { login, relaxCallingHours, shownContactId, sql, sqlAs, waitContact } from "./helpers";

// 朝のスカウトSMS → 本日の架電 → LPアクセス・返信 → 架電・留守電SMS（P1-SCOUT-01〜08）。
// 開発環境は SMS_MODE=mock（実際には送らない＝テストモード）。お客様は架空データだけ。
const KEY = "e2e_scout_key_abcdefghijklmnop";
const ADMIN = "admin@example.test";

async function today() {
  const [{ d }] = await sql<{ d: string }>("select to_char(jst_today(), 'YYYY-MM-DD') d");
  return d;
}

test.describe("朝のスカウトSMSの自動配信と本日の架電", () => {
  test.beforeAll(async () => {
    await relaxCallingHours();
    await sql(`update call_rules set value = value || '{"sender_name":"E2E人材紹介","sender_address":"東京都千代田区1-1","sender_contact":"03-0000-0000","sms_daily_limit_per_device":100,"sms_hours_enforce":false}'::jsonb where key = 'dm_settings'`);
    // 今日の配信をやり直せるように、前回のテストの配信を消す（架空データのみ）
    const d = await today();
    await sql(`delete from dm_campaigns where scout and id in (select campaign_id from scout_runs where run_date = $1)`, [d]);
    await sql(`delete from scout_runs where run_date = $1`, [d]);
    await sql(`update call_rules set value = value || '{"enabled":true,"paused":false,"emergency_stop":false,"start":"07:00","end":"09:00","weekdays":[1,2,3,4,5,6,7],"daily_count":12,"reserve_per_device":10,"overrides":[],"filter":null}'::jsonb where key = 'scout_settings'`);
    await sqlAs(ADMIN, `select dm_sms_webhook_set(encode(extensions.digest('${KEY}', 'sha256'), 'hex'))`);
  });

  test("配信 → 本日の架電に並ぶ → LP・返信でランクが上がる → 架電・留守電SMS → 緊急停止", async ({ page, browser, request }) => {
    const d = await today();
    // 1. SMS管理：テストモードの表示と、早送りで配信（開始10分前に対象を確定 → 終了直前に送り切る）
    await login(page, ADMIN, "/sms");
    await expect(page.getByTestId("scout-test-mode")).toBeVisible();
    const ff = page.getByTestId("scout-fast-forward");
    await ff.getByRole("button", { name: /開始10分前/ }).click();
    await expect(ff).toContainText("対象者を確定しました");
    await ff.getByRole("button", { name: "開始119分後" }).click();
    await expect(ff).toContainText("件 送信（テスト）");
    await ff.getByRole("button", { name: "開始119分後" }).click();
    await expect.poll(async () => (await sql<{ n: number }>(
      "select count(*)::int n from scout_call_items i join scout_runs r on r.id = i.run_id where r.run_date = $1", [d]))[0].n, { timeout: 20_000 }).toBe(12);
    const [run] = await sql<{ test_mode: boolean; planned: number; cid: string }>("select test_mode, planned, campaign_id cid from scout_runs where run_date = $1", [d]);
    expect(run.test_mode).toBe(true);
    expect(run.planned).toBe(12);
    // 送った人は全員別人・別の電話番号。実際の送信はしていない（mock）
    const [chk] = await sql<{ n: number; c: number; p: number; mock: number }>(
      "select count(*)::int n, count(distinct contact_id)::int c, count(distinct dm_sms_phone(contact_id))::int p, count(*) filter (where provider = 'mock')::int mock from dm_recipients where campaign_id = $1 and status = 'sent'", [run.cid]);
    expect(chk).toEqual({ n: 12, c: 12, p: 12, mock: 12 });

    // 2. 本日の架電：送れた 12 人が全員並ぶ（LP を見ていない人も対象）
    await page.goto("/today");
    await expect(page.getByTestId("scout-row")).toHaveCount(12);
    await expect(page.getByTestId("scout-delivery")).toContainText("テストモード");

    const people = await sql<{ id: string; contact_id: string; token: string; phone: string }>(
      "select id, contact_id, token, dm_sms_phone(contact_id) phone from dm_recipients where campaign_id = $1 and status = 'sent' order by sent_at, id", [run.cid]);
    const [lpP, replyP, ngP] = people;

    // 3. LP アクセス（送信直後の自動アクセスは数えないので、送信時刻を 1 分前にずらしてから開く）
    await sql("update dm_recipients set sent_at = now() - interval '1 minute' where campaign_id = $1", [run.cid]);
    const anon = await browser.newContext();
    const lp = await anon.newPage();
    await lp.goto(`/r/${lpP.token}`);
    await expect.poll(async () => (await sql("select 1 from lp_events where recipient_id = $1 and event = 'view' and not suspected_bot", [lpP.id])).length, { timeout: 15_000 }).toBeGreaterThan(0);
    await anon.close();
    await expect.poll(async () => (await sql("select 1 from notifications where kind = 'scout_lp' and link like $1", [`%contact=${lpP.contact_id}%`])).length).toBeGreaterThan(0);

    // 4. 返信：「１」→ 面談希望（S ランク・通知）、「3」→ 興味なし（人材の架電リストから外す）
    const hook = (phone: string, text: string, id: string) =>
      request.post(`/api/webhooks/sms?key=${KEY}&d=1`, { data: { event: "sms:received", id, payload: { messageId: id, message: text, phoneNumber: phone } } });
    const tag = Date.now().toString(36);
    expect((await hook(replyP.phone, "１", `e2e-scout-${tag}-1`)).ok()).toBeTruthy();
    expect((await hook(ngP.phone, "3", `e2e-scout-${tag}-2`)).ok()).toBeTruthy();
    const [ts] = await sql<{ interest: string }>("select interest from contact_talent_status where contact_id = $1", [replyP.contact_id]);
    expect(ts.interest).toBe("interview_wanted");
    const [ng] = await sql<{ status: string }>("select status from scout_call_items where contact_id = $1 and list_date = $2::date", [ngP.contact_id, d]);
    expect(ng.status).toBe("excluded");

    await page.reload();
    await expect(page.getByTestId("scout-row").first()).toHaveAttribute("data-rank", "S");
    await expect(page.getByTestId("scout-row")).toHaveCount(11);

    // 5. 優先順に架電：最初は面談希望の人。留守電で保存 → 留守電SMS（テスト）・次の顧客は表示するが発信はしない
    await page.getByTestId("scout-start-calling").click();
    await waitContact(page);
    await expect.poll(async () => shownContactId(page), { timeout: 20_000 }).toBe(replyP.contact_id);
    await page.getByTestId("dial-button").click();
    await expect(page.getByTestId("hangup-button")).toBeVisible();
    await page.locator('[data-result="voicemail"]').click();
    const save = page.getByTestId("save-next");
    await save.click();
    await save.click({ force: true, timeout: 1000 }).catch(() => {});
    await expect(page.getByText(/留守電SMSを送信しました/)).toBeVisible({ timeout: 20_000 });
    await expect.poll(async () => shownContactId(page), { timeout: 20_000 }).not.toBe(replyP.contact_id);
    await expect(page.getByTestId("hangup-button")).toHaveCount(0);
    const vms = await sql<{ status: string }>("select status from sms_messages where contact_id = $1 and kind = 'voicemail'", [replyP.contact_id]);
    expect(vms).toHaveLength(1); // 連打しても 1 通
    expect(vms[0].status).toBe("sent");

    // 5b. 手持ちの電話でかけて「発信」を押さずに留守番電話を保存しても、留守電SMSが送られ、架電1回として数える（12/17 社長指示）
    const nextId = await shownContactId(page);
    expect(nextId).toBeTruthy();
    await page.locator('[data-result="voicemail"]').click();
    await page.getByTestId("save-next").click();
    await expect.poll(async () => (await sql("select 1 from sms_messages where contact_id = $1 and kind = 'voicemail' and status = 'sent'", [nextId])).length, { timeout: 20_000 }).toBe(1);
    const [cnt] = await sql<{ n: number }>("select call_count n from scout_call_items where contact_id = $1 and list_date = $2::date", [nextId, d]);
    expect(cnt.n).toBe(1);

    // 6. 緊急停止：自動配信・手動の一斉配信・留守電SMSが止まる。解除は管理者
    await page.goto("/sms");
    await page.getByTestId("scout-emergency").click();
    await page.getByRole("button", { name: "緊急停止する" }).click();
    await expect(page.getByText("緊急停止しました")).toBeVisible();
    const [st] = await sql<{ v: boolean }>("select (value->>'emergency_stop')::boolean v from call_rules where key = 'scout_settings'");
    expect(st.v).toBe(true);
    await page.getByRole("button", { name: "緊急停止を解除" }).click();
    await expect(page.getByText("緊急停止を解除しました")).toBeVisible();
  });

  test("架電担当は SMS管理を開けない・本日の架電は見られる", async ({ page }) => {
    await login(page, "caller01@example.test", "/sms");
    await expect(page).toHaveURL(/forbidden/);
    await page.goto("/today");
    await expect(page.getByRole("heading", { name: "本日の架電" })).toBeVisible();
  });

  test("ジョブの合言葉が違うと動かない", async ({ request }) => {
    const r = await request.post("/api/jobs/scout-tick", { headers: { authorization: "Bearer wrong-token" } });
    expect(r.status()).toBe(401);
  });
});
