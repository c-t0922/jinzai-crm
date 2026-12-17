// Cloudflare Workers の入口（OpenNext が作る .open-next/worker.js を包む）。
// 画面・API はそのまま渡し、Cron（wrangler.jsonc の triggers）で 1 分ごとに朝のスカウトSMSの自動配信を呼ぶ（P1-SCOUT-02）。
// @ts-expect-error ビルド時（opennextjs-cloudflare build）に作られるファイル
import handler from "./.open-next/worker.js";

type Env = { JOB_SECRET?: string; SUPABASE_SERVICE_ROLE_KEY?: string; APP_ORIGIN?: string };
type Ctx = { waitUntil(p: Promise<unknown>): void };

async function jobToken(env: Env) {
  if (env.JOB_SECRET && env.JOB_SECRET.length >= 24) return env.JOB_SECRET;
  if (!env.SUPABASE_SERVICE_ROLE_KEY) return null;
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.SUPABASE_SERVICE_ROLE_KEY), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode("iegao-scout-tick"));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}

const worker = {
  fetch: handler.fetch,
  async scheduled(_event: unknown, env: Env, ctx: Ctx) {
    const token = await jobToken(env);
    if (!token) return;
    const origin = (env.APP_ORIGIN || "https://iegao-jinzai-crm.internal").replace(/\/$/, "");
    const req = new Request(`${origin}/api/jobs/scout-tick`, { method: "POST", headers: { authorization: `Bearer ${token}` } });
    ctx.waitUntil(handler.fetch(req, env, ctx));
  },
};

export default worker;
