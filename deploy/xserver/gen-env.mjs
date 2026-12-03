// セルフホスト Supabase の .env を作る（初回だけ。既にある .env は上書きしない）。
// 使い方：node gen-env.mjs <supabaseディレクトリ> <ドメイン 例: crm.example.jp>
// 公式の utils/generate-keys.sh・add-new-auth-keys.sh と同じ形式の鍵を Node だけで作る（外部パッケージ不要）。
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const [dir, domain] = process.argv.slice(2);
if (!dir || !domain || !/^[a-z0-9.-]+$/i.test(domain)) {
  console.error("使い方: node gen-env.mjs <supabaseディレクトリ> <ドメイン>");
  process.exit(1);
}
const out = path.join(dir, ".env");
if (fs.existsSync(out)) {
  console.error(`${out} は既にあります。鍵を作り直すと全員ログアウト・DB に入れなくなるため上書きしません。`);
  process.exit(1);
}

const hex = (n) => crypto.randomBytes(n).toString("hex");
const b64 = (n) => crypto.randomBytes(n).toString("base64");
const b64url = (s) => Buffer.from(s).toString("base64url");

const jwtSecret = b64(30);
const iat = Math.floor(Date.now() / 1000);
const exp = iat + 5 * 365 * 24 * 3600;
const hs256 = (payload) => {
  const data = `${b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${b64url(JSON.stringify(payload))}`;
  return `${data}.${crypto.createHmac("sha256", jwtSecret).update(data).digest("base64url")}`;
};

// 非対称鍵（ES256）：ログインのトークンをアプリ側で往復なしに検証できる（Supabase クラウドと同じ方式）
const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
const jwk = privateKey.export({ format: "jwk" });
const kid = crypto.randomUUID();
const oct = { kty: "oct", k: Buffer.from(jwtSecret).toString("base64url"), alg: "HS256" };
const ec = { kty: "EC", kid, use: "sig", alg: "ES256", ext: true, crv: jwk.crv, x: jwk.x, y: jwk.y };
const jwtKeys = [{ ...ec, key_ops: ["sign", "verify"], d: jwk.d }, oct];
const jwtJwks = { keys: [{ ...ec, key_ops: ["verify"] }, oct] };
const es256 = (payload) => {
  const data = `${b64url(JSON.stringify({ alg: "ES256", typ: "JWT", kid }))}.${b64url(JSON.stringify(payload))}`;
  const sig = crypto.sign("SHA256", Buffer.from(data), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url");
  return `${data}.${sig}`;
};
const opaque = (prefix) => {
  const mid = prefix + crypto.randomBytes(17).toString("base64url").slice(0, 22);
  return `${mid}_${crypto.createHash("sha256").update(`supabase-self-hosted|${mid}`).digest("base64url").slice(0, 8)}`;
};

const url = `https://${domain}`;
const values = {
  COMPOSE_FILE: "docker-compose.yml:docker-compose.iegao.yml",
  POSTGRES_PASSWORD: hex(24),
  JWT_SECRET: jwtSecret,
  ANON_KEY: hs256({ role: "anon", iss: "supabase", iat, exp }),
  SERVICE_ROLE_KEY: hs256({ role: "service_role", iss: "supabase", iat, exp }),
  SUPABASE_PUBLISHABLE_KEY: opaque("sb_publishable_"),
  SUPABASE_SECRET_KEY: opaque("sb_secret_"),
  ANON_KEY_ASYMMETRIC: es256({ role: "anon", iss: "supabase", iat, exp }),
  SERVICE_ROLE_KEY_ASYMMETRIC: es256({ role: "service_role", iss: "supabase", iat, exp }),
  JWT_KEYS: JSON.stringify(jwtKeys),
  JWT_JWKS: JSON.stringify(jwtJwks),
  DASHBOARD_USERNAME: "iegao",
  DASHBOARD_PASSWORD: hex(16),
  SECRET_KEY_BASE: b64(48),
  REALTIME_DB_ENC_KEY: hex(8),
  VAULT_ENC_KEY: hex(16),
  PG_META_CRYPTO_KEY: b64(24),
  LOGFLARE_PUBLIC_ACCESS_TOKEN: b64(24),
  LOGFLARE_PRIVATE_ACCESS_TOKEN: b64(24),
  S3_PROTOCOL_ACCESS_KEY_ID: hex(16),
  S3_PROTOCOL_ACCESS_KEY_SECRET: hex(32),
  MINIO_ROOT_PASSWORD: hex(16),
  POOLER_TENANT_ID: "iegao",
  SITE_DOMAIN: domain,
  SITE_ADDRESS: domain,
  // 公開 URL（アプリと同じドメインの /auth/v1・/rest/v1 で受ける）
  SUPABASE_PUBLIC_URL: url,
  API_EXTERNAL_URL: `${url}/auth/v1`,
  SITE_URL: url,
  ADDITIONAL_REDIRECT_URLS: `${url}/**`,
  // 新規登録は管理者の招待のみ（クラウドと同じ）
  DISABLE_SIGNUP: "true",
  ENABLE_EMAIL_SIGNUP: "true",
  ENABLE_PHONE_SIGNUP: "false",
  ENABLE_PHONE_AUTOCONFIRM: "false",
  ENABLE_ANONYMOUS_USERS: "false",
  // pg_trgm 等は extensions スキーマにある（クラウドと同じ検索パス）
  PGRST_DB_EXTRA_SEARCH_PATH: "public,extensions",
  OPENAI_API_KEY: "",
  STUDIO_DEFAULT_ORGANIZATION: "IEGAO",
  STUDIO_DEFAULT_PROJECT: "jinzai-crm",
};

const example = fs.readFileSync(path.join(dir, ".env.example"), "utf8").split("\n");
const seen = new Set();
const lines = example.map((line) => {
  const m = /^([A-Z0-9_]+)=/.exec(line);
  if (!m || !(m[1] in values)) return line;
  seen.add(m[1]);
  return `${m[1]}=${values[m[1]]}`;
});
for (const [k, v] of Object.entries(values)) if (!seen.has(k)) lines.push(`${k}=${v}`);
fs.writeFileSync(out, lines.join("\n"), { mode: 0o600 });
console.log(`${out} を作成しました（権限 600）。`);
