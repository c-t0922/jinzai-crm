// 改善前後の比較用：主要画面の表示時間・架電1件あたりの操作数を計測（架空データ）
import { chromium } from "@playwright/test";
const BASE = "http://127.0.0.1:3000";
const tag = process.argv[2] ?? "before";
const out = {};
const browser = await chromium.launch({ executablePath: process.env.PW_CHROMIUM_PATH ?? "/opt/pw-browsers/chromium" });
async function login(ctx, email, next) {
  const p = await ctx.newPage();
  await p.goto(`${BASE}/login?next=${encodeURIComponent(next)}`);
  await p.fill("#email", email); await p.fill("#password", "LocalDev#2026");
  await p.click("button[type=submit]");
  await p.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 30000 });
  return p;
}
async function timeNav(p, url, readySel) {
  const runs = [];
  for (let i = 0; i < 4; i++) {
    const t = Date.now();
    await p.goto(BASE + url, { waitUntil: "commit" });
    await p.waitForSelector(readySel, { timeout: 30000 });
    runs.push(Date.now() - t);
  }
  runs.shift(); // 初回（コンパイル・キャッシュ）は除外
  return Math.round(runs.reduce((a, b) => a + b) / runs.length);
}
for (const [name, email, w, h] of [["pc", "pm@example.test", 1366, 768], ["sp", "exec@example.test", 390, 844]]) {
  const ctx = await browser.newContext({ viewport: { width: w, height: h } });
  const p = await login(ctx, email, "/dashboard");
  out[`dashboard_${name}_ms`] = await timeNav(p, "/dashboard", process.env.DASH_SEL ?? "[data-testid=kpi-calls]");
  await p.screenshot({ path: `${process.env.SHOTS ?? "/tmp"}/${tag}-dashboard-${name}.png`, fullPage: name === "sp" });
  await ctx.close();
}
// 架電センター（架電担当）
{
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 768 } });
  const p = await login(ctx, "caller01@example.test", "/call-center");
  out.callcenter_ms = await timeNav(p, "/call-center", "[data-testid=contact-name]");
  await p.screenshot({ path: `${process.env.SHOTS ?? "/tmp"}/${tag}-callcenter-pc.png` });
  // 不在1件の登録：発信→不在→保存 の所要時間
  const samples = [];
  for (let i = 0; i < 3; i++) {
    await p.waitForSelector("[data-testid=contact-name]");
    const name = await p.textContent("[data-testid=contact-name]");
    const t = Date.now();
    await p.click("[data-testid=dial-button]");
    if (process.env.QUICK === "1") {
      await p.click("[data-testid=manual-no-answer]");
    } else {
      await p.click("[data-testid=manual-no-answer]");
      await p.click("[data-testid=save-next]");
    }
    await p.waitForFunction((n) => document.querySelector("[data-testid=contact-name]")?.textContent !== n, name, { timeout: 15000 });
    samples.push(Date.now() - t);
  }
  out.noanswer_cycle_ms = Math.round(samples.reduce((a, b) => a + b) / samples.length);
  await ctx.close();
  const m = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const mp = await login(m, "caller02@example.test", "/call-center");
  await mp.waitForSelector("[data-testid=contact-name]");
  await mp.screenshot({ path: `${process.env.SHOTS ?? "/tmp"}/${tag}-callcenter-sp.png`, fullPage: true });
  await m.close();
}
await browser.close();
console.log(JSON.stringify(out, null, 1));
