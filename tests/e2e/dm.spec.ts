import { expect, test } from "@playwright/test";
import { login, sql } from "./helpers";

// DM（メール）→ 本人がボタンで「電話希望」→ 電話希望の人で架電リスト（P2-DM-01）。開発環境は MAIL_MODE=mock（実際には送らない）
test.describe("DM 配信", () => {
  test("メールを送り、電話希望の人だけを架電リストに入れられる", async ({ page, browser }) => {
    await login(page, "admin@example.test", "/dm");
    await page.fill("#dm-name", "テスト株式会社 人材紹介");
    await page.fill("#dm-email", "dm@example.test");
    await page.fill("#dm-addr", "東京都千代田区丸の内1-1-1");
    await page.fill("#dm-contact", "03-0000-0000");
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await expect(page.getByText("設定済み")).toBeVisible();

    await page.goto("/dm/new");
    await page.getByRole("radio", { name: "メール" }).click();
    await page.getByRole("button", { name: "東京都" }).click();
    await expect(page.getByTestId("dm-eligible")).not.toHaveText("—");
    await page.fill("#dm-cname", "E2E 東京");
    // 条件に合う全員が対象（P2-DM-14）
    // 開いた人・予約した人を架電する担当（P2-DM-06）
    const [caller] = await sql<{ id: string }>("select id from users where email = 'caller02@example.test'");
    await page.selectOption("#dm-caller", caller.id);
    const eligible = Number((await page.getByTestId("dm-eligible").innerText()).replace(/[^\d]/g, ""));
    await page.getByRole("button", { name: /人で配信を作成/ }).click();
    await page.waitForURL(/\/dm\/[0-9a-f-]{36}$/);
    const campaignId = page.url().split("/").pop()!;
    await expect(page.getByTestId("dm-target")).toContainText(eligible.toLocaleString("ja-JP"));
    await expect(page.getByTestId("dm-status")).toContainText("未配信");

    // 1 回目：2 人だけ送る → 配信済み 2・残り 対象者数−2
    await page.fill("#dm-count", "2");
    await page.getByTestId("dm-send").click();
    await expect(page.getByText(/今回の 2通を送信しました/)).toBeVisible();
    await expect(page.getByTestId("dm-sent")).toContainText("2");
    await expect(page.getByTestId("dm-remaining")).toContainText((eligible - 2).toLocaleString("ja-JP"));
    await expect(page.getByTestId("dm-status")).toContainText("配信中");
    // 2 回目（追加配信）：残りから 1 人 → 配信済み 3。前回の 2 人には送らない
    await page.fill("#dm-count", "1");
    await expect(page.getByTestId("dm-send")).toContainText("1 人に追加配信");
    await page.getByTestId("dm-send").click();
    await expect(page.getByText(/今回の 1通を送信しました/)).toBeVisible();
    await expect(page.getByTestId("dm-sent")).toContainText("3");
    await expect(page.getByTestId("dm-remaining")).toContainText((eligible - 3).toLocaleString("ja-JP"));
    const [dup] = await sql<{ n: number; sent: number }>(
      "select count(*)::int as sent, (count(*) - count(distinct contact_id))::int as n from dm_recipients where campaign_id = $1 and status = 'sent'", [campaignId]);
    expect(dup).toEqual({ n: 0, sent: 3 });
    const [rcp, rcp2, rcp3] = await sql<{ token: string; contact_id: string; last_name: string }>(
      "select r.token, r.contact_id, c.last_name from dm_recipients r join contacts c on c.id = r.contact_id where r.campaign_id = $1 and r.status = 'sent' order by r.id limit 3", [campaignId]);
    expect(rcp && rcp2 && rcp3).toBeTruthy();

    // 本人（未ログイン）が専用ページを開き、日時を決めずに「電話希望」を送る
    const anon = await browser.newContext();
    const p2 = await anon.newPage();
    await p2.goto(`/r/${rcp.token}`);
    await expect(p2.getByTestId("lp-name")).toContainText(rcp.last_name);
    await expect(p2.locator("main[data-lp-variant]")).toHaveAttribute("data-lp-variant", "1");
    await expect(p2.getByTestId("lp-cta")).toHaveText(/無料で年収の可能性を確認する/);
    await p2.getByTestId("lp-cta").click();
    await p2.getByRole("button", { name: "日時を決めずに相談したい" }).click();
    await p2.getByLabel("土日").check();
    await p2.getByTestId("reply-call").click();
    await expect(p2.getByText("ありがとうございます")).toBeVisible();

    // 別の人はカレンダーで日時を予約する
    await p2.goto(`/r/${rcp2.token}?v=2`);
    await expect(p2.locator("main[data-lp-variant]")).toHaveAttribute("data-lp-variant", "2");
    await p2.getByTestId("lp-cta").click();
    await p2.getByRole("radiogroup", { name: "時間" }).getByRole("radio").and(p2.locator(":enabled")).first().click();
    await p2.getByTestId("lp-book").click();
    await expect(p2.getByTestId("lp-booked")).toContainText("ご予約を承りました");
    await expect(p2.getByTestId("lp-add-calendar")).toHaveAttribute("href", /calendar\.google\.com\/calendar\/render\?action=TEMPLATE/);
    await anon.close();
    await expect.poll(async () => (await sql<{ booked_slot: string | null; opened_at: string | null }>("select booked_slot, opened_at from dm_recipients where token = $1", [rcp2.token]))[0].booked_slot).not.toBeNull();
    // 予約すると Google Meet の URL が発行・送信され（開発環境は仮の URL）、専用ページにも参加ボタンが出る（P2-DM-08）
    await expect.poll(async () => (await sql<{ meet_url: string | null }>("select meet_url from dm_recipients where token = $1", [rcp2.token]))[0].meet_url).toMatch(/^https:\/\/meet\.google\.com\//);
    const p3 = await browser.newPage();
    await p3.goto(`/r/${rcp2.token}`);
    await expect(p3.getByTestId("lp-meet")).toHaveAttribute("href", /^https:\/\/meet\.google\.com\//);
    await p3.close();

    // 開いた・予約した 2 人は担当に割り当てられ、架電センターに並ぶ
    await expect.poll(async () => (await sql<{ n: number }>(
      "select count(*)::int as n from assignments where released_at is null and user_id = $1 and contact_id = any($2::uuid[])", [caller.id, [rcp.contact_id, rcp2.contact_id]]))[0].n).toBe(2);

    // 担当の架電者は「DMの反応（リアルタイム）」で開いた人を見て、架電センターへ進める（P2-DM-10）
    const cctx = await browser.newContext();
    // PC の通知を記録するだけの差し替え（ブラウザの通知許可ダイアログは自動テストで押せないため）
    await cctx.addInitScript(() => {
      const w = window as unknown as { __notes: string[]; Notification: unknown };
      w.__notes = [];
      class FakeNotification {
        static permission = "default";
        static requestPermission() { FakeNotification.permission = "granted"; return Promise.resolve("granted"); }
        onclick: (() => void) | null = null;
        constructor(title: string) { w.__notes.push(title); }
        close() {}
      }
      w.Notification = FakeNotification;
    });
    const cp = await cctx.newPage();
    await login(cp, "caller02@example.test", "/dm-live");
    await cp.getByTestId("dm-notify").click();
    await expect(cp.getByTestId("dm-notify-on")).toBeVisible();
    await expect(cp.getByTestId("dm-live-row").filter({ hasText: rcp2.last_name })).toBeVisible();
    // 画面を開いたまま、別の人が専用ページを開くと、再読み込みしなくても新着として出る（ブラウザから直接取得）
    const anon2 = await browser.newContext();
    await (await anon2.newPage()).goto(`/r/${rcp3.token}`);
    await expect.poll(async () => (await sql<{ opened_at: string | null }>("select opened_at from dm_recipients where token = $1", [rcp3.token]))[0].opened_at).not.toBeNull();
    await anon2.close();
    await expect(cp.getByTestId("dm-live-row").filter({ hasText: rcp3.last_name }).filter({ hasText: "新着" })).toBeVisible({ timeout: 25_000 });
    await expect.poll(() => cp.evaluate(() => (window as unknown as { __notes: string[] }).__notes.join("|"))).toContain(`DMの反応：${rcp3.last_name}`);
    await cp.getByTestId("dm-live-row").filter({ hasText: rcp2.last_name }).first().getByTestId("dm-live-call").click();
    await cp.waitForURL(new RegExp(`/call-center\\?contact=${rcp2.contact_id}`));
    await cctx.close();

    // 配信ごとに専用ページのデザインを LP② に切り替えると、開いた人には LP② が出る（P2-DM-16）
    await page.reload();
    await page.getByTestId("dm-lp-2").click();
    await expect.poll(async () => (await sql<{ lp_variant: number }>("select lp_variant from dm_campaigns where id = $1", [campaignId]))[0].lp_variant).toBe(2);
    const anon3 = await browser.newContext();
    const p4 = await anon3.newPage();
    await p4.goto(`/r/${rcp3.token}`);
    await expect(p4.locator("main[data-lp-variant]")).toHaveAttribute("data-lp-variant", "2");
    await anon3.close();
    await page.reload();
    await expect(page.getByTestId("dm-call-wanted")).toContainText("2");
    await expect(page.getByTestId("dm-opened")).toContainText("3");
    await expect(page.getByText("予約", { exact: true }).first()).toBeVisible();
    await page.getByRole("link", { name: "この人たちで架電リストを作成" }).click();
    await expect(page.locator("#name")).toHaveValue("DM 予約・電話希望・ページを見た人");
    await expect(page.getByText("条件に一致").locator("xpath=following-sibling::dd[1]")).not.toHaveText("0");
  });

  test("開くと開封が記録され、反応は記録されない。配信停止は確認後に記録される", async ({ page }) => {
    const [r] = await sql<{ token: string; id: string }>("select token, id from dm_recipients where response is null and status = 'sent' limit 1");
    test.skip(!r, "送信済みの DM がない");
    await page.goto(`/r/${r.token}?a=stop`);
    await expect.poll(async () => (await sql<{ opened_at: string | null }>("select opened_at from dm_recipients where id = $1", [r.id]))[0].opened_at).not.toBeNull();
    let [row] = await sql<{ response: string | null }>("select response from dm_recipients where id = $1", [r.id]);
    expect(row.response).toBeNull();
    await page.getByRole("button", { name: "配信を停止する" }).click();
    await expect(page.getByText("配信を停止しました")).toBeVisible();
    [row] = await sql<{ response: string | null }>("select response from dm_recipients where id = $1", [r.id]);
    expect(row.response).toBe("opt_out");
  });

  test("SMS を端末ごとに送り、「はい」の返信で電話希望になる", async ({ page, request }) => {
    await login(page, "admin@example.test", "/dm");
    await page.fill("#dm-name", "テスト株式会社 人材紹介");
    await page.fill("#dm-addr", "東京都千代田区丸の内1-1-1");
    await page.fill("#dm-contact", "03-0000-0000");
    await page.fill("#dm-sms-interval", "5");
    await page.getByRole("button", { name: "保存", exact: true }).click();
    await expect(page.getByText("今日 0 / 100 通").first()).toBeVisible();

    await page.goto("/dm/new");
    await expect(page.getByRole("radio", { name: /SMS/ })).toHaveAttribute("aria-checked", "true");
    await page.getByRole("button", { name: "神奈川県" }).click();
    await expect(page.getByTestId("dm-eligible")).not.toHaveText("—");
    await expect(page.getByText("配信停止は「停止」と返信")).toBeVisible();
    await page.fill("#dm-cname", "E2E SMS 神奈川");
    await page.getByRole("button", { name: /人で配信を作成/ }).click();
    await page.waitForURL(/\/dm\/[0-9a-f-]{36}$/);
    const campaignId = page.url().split("/").pop()!;

    await page.fill("#dm-count", "3");
    await page.getByTestId("dm-send").click();
    await expect(page.getByText(/次の送信まで/)).toBeVisible();
    await expect(page.getByText(/今回の 3件を送信しました/)).toBeVisible({ timeout: 30_000 });
    const devices = await sql<{ device_key: string }>("select distinct device_key from dm_recipients where campaign_id = $1 and status = 'sent'", [campaignId]);
    expect(devices.length).toBe(2);

    // 端末アプリからの返信の転送（Webhook）。鍵はテスト用に直接登録する
    const key = "e2e_key_abcdefghijklmnopqrstuv";
    await sql("update call_rules set value = jsonb_build_object('key_hash', encode(extensions.digest($1::text, 'sha256'), 'hex')) where key = 'dm_sms_webhook'", [key]);
    const [r] = await sql<{ phone: string }>(
      `select p.phone_e164 as phone from dm_recipients r join contact_phones p on p.contact_id = r.contact_id and p.phone_e164 ~ '^\\+81[789]0'
       where r.campaign_id = $1 and r.status = 'sent' order by p.is_primary desc limit 1`, [campaignId]);
    const bad = await request.post(`/api/webhooks/sms?key=wrong_key_abcdefghijklmnopqrs`, { data: { event: "sms:received", payload: { phoneNumber: r.phone, message: "はい" } } });
    expect(bad.status()).toBe(401);
    const res = await request.post(`/api/webhooks/sms?key=${key}`, { data: { event: "sms:received", payload: { phoneNumber: r.phone, message: "はい、お願いします" } } });
    expect(res.status()).toBe(200);

    await page.reload();
    await expect(page.getByTestId("dm-call-wanted")).toContainText("1");
    await expect(page.getByText("「はい、お願いします」")).toBeVisible();
  });

  test("自分あてにテスト送信でき、テスト用ページでは予約が記録されない", async ({ page, browser }) => {
    await login(page, "admin@example.test", "/dm/new");
    await page.fill("#dm-test-name", "千葉");
    await page.fill("#dm-test-to", "090-1234-5678");
    await page.getByRole("button", { name: "今の文面でテスト送信" }).click();
    await expect(page.getByText(/テスト送信しました/)).toBeVisible();
    const [t] = await sql<{ token: string }>("select token from dm_test_links order by created_at desc limit 1");
    expect(t).toBeTruthy();
    const before = await sql<{ n: string }>("select count(*) n from dm_recipients where booked_slot is not null");

    const anon = await browser.newContext();
    const p2 = await anon.newPage();
    await p2.goto(`/r/${t.token}`);
    await expect(p2.getByTestId("lp-test-banner")).toBeVisible();
    await expect(p2.getByTestId("lp-name")).toContainText("千葉");
    await p2.getByTestId("lp-cta").click();
    await p2.getByRole("radiogroup", { name: "時間" }).getByRole("radio").and(p2.locator(":enabled")).first().click();
    await p2.getByTestId("lp-book").click();
    await expect(p2.getByTestId("lp-booked")).toBeVisible();
    await anon.close();
    const after = await sql<{ n: string }>("select count(*) n from dm_recipients where booked_slot is not null");
    expect(after[0].n).toBe(before[0].n);
    // テストの予約でも、テスト送信の宛先に Meet の URL が送られる
    await expect.poll(async () => (await sql<{ meet_url: string | null }>("select meet_url from dm_test_links where token = $1", [t.token]))[0].meet_url).not.toBeNull();
  });

  test("専用ページの見本（LP①・LP②）はスマホ幅で横にはみ出さず、最初の画面に見出し・実績・申し込みボタンが入る", async ({ browser }) => {
    for (const v of [1, 2]) for (const [w, h] of [[320, 568], [375, 667], [390, 844], [430, 932]]) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, isMobile: true, hasTouch: true });
      const p = await ctx.newPage();
      await p.goto(`/r/demo/${v}`);
      const m = await p.evaluate(() => ({
        sw: document.documentElement.scrollWidth,
        h1: document.querySelector("h1")!.getBoundingClientRect().right,
        stats: document.querySelector("dl")!.getBoundingClientRect().bottom,
        cta: document.querySelector("[data-testid=lp-cta]")!.getBoundingClientRect(),
      }));
      expect(m.sw, `LP${v} ${w}px`).toBeLessThanOrEqual(w);
      expect(m.h1).toBeLessThanOrEqual(w);
      expect(m.stats).toBeLessThanOrEqual(m.cta.top);
      expect(m.cta.height).toBeGreaterThanOrEqual(56);
      expect(m.cta.bottom).toBeLessThanOrEqual(h);
      await ctx.close();
    }
  });

  test("無効なリンクは「見つかりません」", async ({ page }) => {
    await page.goto("/r/AAAAAAAAAAAAAAAAAAAAAAAAAA");
    await expect(page.getByText("ページが見つかりません")).toBeVisible();
  });
});
