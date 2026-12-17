import "server-only";

/**
 * ジョブの合言葉。JOB_SECRET があればそれ、無ければバッチ用の鍵（SUPABASE_SERVICE_ROLE_KEY）から作った値。
 * Cloudflare の Cron は同じ Worker の中から呼ぶので、鍵そのものは外に出ない（新しい鍵の設定が要らない）。
 */
export async function expectedJobToken(env: { JOB_SECRET?: string; SUPABASE_SERVICE_ROLE_KEY?: string } = { JOB_SECRET: process.env.JOB_SECRET, SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY }) {
  if (env.JOB_SECRET && env.JOB_SECRET.length >= 24) return env.JOB_SECRET;
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) return null;
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode("iegao-scout-tick"));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}

function safeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export async function jobTokenOk(authorization: string | null) {
  const want = await expectedJobToken();
  const got = authorization?.replace(/^Bearer\s+/i, "") ?? "";
  return !!want && !!got && safeEqual(got, want);
}
