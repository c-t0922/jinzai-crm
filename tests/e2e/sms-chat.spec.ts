import { expect, test } from "@playwright/test";
import { login, sql, sqlAs } from "./helpers";

// SMS のやり取り（P2-DM-18）。開発環境は SMS_MODE=mock（実際には送らない）
const KEY = "e2ekey_abcdefghijklmnopqrstuv";

test.describe("SMS のやり取り", () => {
  test("返信が会話として並び、画面から返事を送れる。配信停止した人には送れない", async ({ page, request }) => {
    // 準備：SMS の DM を 2 人に送ったことにし、返信の受け取り鍵を登録する
    await sql(`update call_rules set value = value || '{"sms_hours_enforce":false}' where key = 'dm_settings'`);
    const [{ ppl }] = await sqlAs<{ ppl: { phone: string; id: string }[] }>("admin@example.test", `
      with s as (select dm_settings_update('{"sender_name":"E2E人材紹介","sender_email":"","sender_address":"東京都千代田区1-1","sender_contact":"03-0000-0000","daily_limit":300,"resend_interval_days":30,"sms_daily_limit_per_device":100,"sms_interval_seconds":30}'::jsonb)),
      k as (select dm_sms_webhook_set(encode(extensions.digest('${KEY}', 'sha256'), 'hex')) from s),
      c as (select dm_campaign_create('E2E やり取り', '', '{姓}様 ご案内', '{}'::jsonb, 2, 'sms') as cid from k),
      g as (select dm_claim_sms_batch((select cid from c), array['1'], 2) as j),
      r as (select dm_record_results((select jsonb_agg(jsonb_build_object('id', x->>'id', 'ok', true, 'provider', 'mock')) from jsonb_array_elements((select j from g)->'items') x)) as n)
      select (select jsonb_agg(jsonb_build_object('phone', x->>'phone', 'id', x->>'id')) from jsonb_array_elements((select j from g)->'items') x, r) as ppl`);
    expect(ppl).toHaveLength(2);
    // dm_settings_update で外れた時間帯の制限を、もう一度外す（夜間でもテストできるように）
    await sql(`update call_rules set value = value || '{"sms_hours_enforce":false}' where key = 'dm_settings'`);
    const [a, b] = ppl;
    const hook = (phone: string, text: string, id: string) =>
      request.post(`/api/webhooks/sms?key=${KEY}&d=1`, { data: { event: "sms:received", id, payload: { messageId: id, message: text, phoneNumber: phone } } });
    const tag = Date.now().toString(36);
    expect((await hook(a.phone, "どんな求人がありますか？", `e2e-${tag}-1`)).ok()).toBeTruthy();
    expect((await hook(a.phone, "どんな求人がありますか？", `e2e-${tag}-1`)).ok()).toBeTruthy(); // 再送は 1 件だけ
    expect((await hook(b.phone, "停止", `e2e-${tag}-2`)).ok()).toBeTruthy();
    const [ca] = await sql<{ contact_id: string }>("select contact_id from dm_recipients where id = $1", [a.id]);
    const [cb] = await sql<{ contact_id: string }>("select contact_id from dm_recipients where id = $1", [b.id]);
    const [{ n }] = await sql<{ n: number }>("select count(*)::int n from sms_messages where external_id = $1", [`e2e-${tag}-1`]);
    expect(n).toBe(1);

    await login(page, "admin@example.test", "/messages");
    await expect(page.getByTestId("sms-thread-list")).toContainText("どんな求人がありますか？");
    await page.goto(`/messages/${ca.contact_id}`);
    await expect(page.getByTestId("sms-messages")).toContainText("一斉DM「E2E やり取り」を送信");
    await expect(page.getByTestId("sms-messages")).toContainText("どんな求人がありますか？");
    await page.fill("#sms-text", "ご返信ありがとうございます。お電話でご説明してもよろしいでしょうか？");
    await page.getByTestId("sms-send").click();
    await expect(page.getByText(/端末1から送りました/)).toBeVisible();
    await expect(page.getByTestId("sms-messages")).toContainText("お電話でご説明してもよろしいでしょうか？");
    const [sent] = await sql<{ status: string; device_key: string; body: string }>(
      "select status, device_key, body from sms_messages where contact_id = $1 and direction = 'out' order by created_at desc limit 1", [ca.contact_id]);
    expect(sent.status).toBe("sent");
    expect(sent.device_key).toBe("1");
    expect(sent.body).toContain("E2E人材紹介");
    const [{ unread }] = await sql<{ unread: number }>("select count(*)::int unread from sms_messages where contact_id = $1 and direction = 'in' and read_at is null", [ca.contact_id]);
    expect(unread).toBe(0);

    await page.goto(`/messages/${cb.contact_id}`);
    await expect(page.getByTestId("sms-blocked")).toContainText("配信停止");
    await expect(page.locator("#sms-text")).toHaveCount(0);
  });
});
