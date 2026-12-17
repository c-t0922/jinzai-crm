/**
 * 外部 HP・LP・記事メディアからの問い合わせ受信（P4-01）。受信 API・画面・テストで共通に使う定義。
 * 仕様の正本は shared/API_CONTRACT.md。項目を変えるときは仕様書と CHANGELOG も更新すること。
 * 個人情報を扱うため、この中でログ出力はしない。
 */
import { z } from "zod";
import { EMPLOYMENT_TYPES, normalizePhoneJp, PREFS } from "@/lib/import/normalize";

export const WEB_INQUIRY_SCHEMA_VERSION = "1";
/** 本文の上限（バイト）。これを超えたら 413 */
export const WEB_INQUIRY_MAX_BYTES = 64 * 1024;

export const INCOME_BAND_CODES = ["u100", "100", "200", "300", "400", "500", "600", "700", "800", "900", "1000plus"] as const;
export const INCOME_BAND_LABEL: Record<(typeof INCOME_BAND_CODES)[number], string> = {
  u100: "100万円未満", "100": "100万円台", "200": "200万円台", "300": "300万円台", "400": "400万円台", "500": "500万円台",
  "600": "600万円台", "700": "700万円台", "800": "800万円台", "900": "900万円台", "1000plus": "1,000万円以上",
};
export const CONTACT_METHOD_LABEL = { phone: "電話", sms: "SMS", email: "メール", line: "LINE", any: "どれでも" } as const;
export const FORM_TYPES = ["inquiry", "diagnosis", "meeting_request", "other"] as const;

export const INQUIRY_STATUS_LABEL = {
  new: "未対応",
  in_progress: "対応中",
  contacted: "連絡済み",
  closed: "完了",
  invalid: "無効（いたずら等）",
} as const;
export type InquiryStatus = keyof typeof INQUIRY_STATUS_LABEL;

export const CHANNEL_CATEGORY_LABEL = {
  existing: "既存住宅リスト",
  organic_search: "自然検索",
  generative_ai: "生成AI",
  social: "SNS",
  referral: "紹介・提携",
  direct: "直接アクセス",
  other: "その他",
  unknown: "流入元不明",
} as const;
export type ChannelCategory = keyof typeof CHANNEL_CATEGORY_LABEL;
/** 新規集客（オーガニック）として数える分類。既存住宅リストと流入元不明は含めない */
export const ORGANIC_CATEGORIES: ChannelCategory[] = ["organic_search", "generative_ai", "social"];

export const CHANNEL_BASIS_LABEL = {
  utm: "UTM",
  referrer: "参照元",
  self_reported: "本人申告",
  direct: "参照元なし",
  unknown: "記録なし",
  manual: "手入力",
} as const;

const s = (max: number) => z.string().trim().max(max);
const optStr = (max: number) => s(max).optional().nullable().transform((v) => (v ? v : null));
const url = z.string().trim().max(2000).url().refine((v) => /^https?:\/\//i.test(v), "http(s) の URL を指定してください");
const optUrl = url.optional().nullable().transform((v) => v ?? null);
const isoDateTime = z.string().datetime({ offset: true });

const utmSchema = z
  .object({ source: optStr(200), medium: optStr(200), campaign: optStr(200), content: optStr(200), term: optStr(200) })
  .strict();

const touchSchema = z
  .object({
    at: isoDateTime.optional().nullable(),
    landingUrl: optUrl,
    // 参照元が無かった（直接アクセス）は null か空文字で送る。項目ごと省略すると「記録なし」と区別できないので必ず送る
    referrerUrl: z.union([url, z.literal("")]).optional().nullable().transform((v) => (v ? v : null)),
    utm: utmSchema.optional().nullable(),
  })
  .strict();

const slotSchema = z.object({ start: isoDateTime, end: isoDateTime.optional().nullable() }).strict();

export const webInquirySchema = z
  .object({
    schemaVersion: z.literal(WEB_INQUIRY_SCHEMA_VERSION),
    eventId: z.string().trim().min(8).max(100).regex(/^[A-Za-z0-9._:-]+$/, "英数字と . _ : - だけで指定してください"),
    sourceSite: z.string().trim().min(1).max(60).regex(/^[a-z0-9][a-z0-9._-]*$/, "英小文字・数字・. _ - で指定してください"),
    formType: z.enum(FORM_TYPES).default("inquiry"),
    submittedAt: isoDateTime,
    ownOrigins: z.array(url).max(10).optional(),
    customer: z
      .object({
        externalCustomerId: optStr(100),
        name: s(100).min(1),
        nameKana: optStr(100),
        phone: optStr(30),
        email: z.string().trim().max(254).email().optional().nullable().transform((v) => (v ? v.toLowerCase() : null)),
        age: z.number().int().min(15).max(99).optional().nullable(),
        prefecture: z.enum(PREFS as [string, ...string[]]).optional().nullable(),
        city: optStr(100),
        currentJob: optStr(100),
        employmentType: z.enum(Object.keys(EMPLOYMENT_TYPES) as [keyof typeof EMPLOYMENT_TYPES, ...(keyof typeof EMPLOYMENT_TYPES)[]]).optional().nullable(),
        currentIncomeBand: z.enum(INCOME_BAND_CODES).optional().nullable(),
        desiredIncomeBand: z.enum(INCOME_BAND_CODES).optional().nullable(),
        consultation: optStr(2000),
        preferredContactMethod: z.enum(["phone", "sms", "email", "line", "any"]).optional().nullable(),
        preferredContactTime: optStr(200),
        preferredMeetingSlots: z.array(slotSchema).max(5).optional(),
        preferredMeetingNote: optStr(200),
      })
      .strict(),
    consent: z
      .object({
        privacyPolicyAgreed: z.boolean(),
        contactAgreed: z.boolean().optional().nullable(),
        privacyPolicyVersion: optStr(50),
        consentTextVersion: optStr(50),
        agreedAt: isoDateTime.optional().nullable(),
      })
      .strict(),
    marketing: z
      .object({
        firstTouch: touchSchema.optional().nullable(),
        lastTouch: touchSchema.optional().nullable(),
        inquiryPageUrl: optUrl,
        articleId: optStr(100),
        articleTitle: optStr(200),
        diagnosis: z
          .object({ id: optStr(100), resultCode: optStr(100), resultLabel: optStr(200), summary: optStr(1000) })
          .strict()
          .optional()
          .nullable(),
        // 本人がフォームで選んだ「何で知りましたか」（経路マスタのコード）。推測した値は入れないこと
        selfReportedChannel: z.string().trim().max(40).regex(/^[a-z][a-z0-9_]*$/).optional().nullable(),
      })
      .strict()
      .prefault({}),
  })
  .strict()
  .superRefine((v, ctx) => {
    if (!v.customer.phone && !v.customer.email) {
      ctx.addIssue({ code: "custom", path: ["customer", "phone"], message: "電話番号かメールアドレスのどちらかは必須です" });
    }
    if (v.customer.phone && !normalizePhoneJp(v.customer.phone)) {
      ctx.addIssue({ code: "custom", path: ["customer", "phone"], message: "日本の電話番号として読み取れません" });
    }
  });

export type WebInquiryInput = z.input<typeof webInquirySchema>;
export type WebInquiry = z.output<typeof webInquirySchema>;

export type ValidationIssue = { path: string; message: string };

/** 検証。失敗時は項目のパスと理由だけ返す（値は返さない＝個人情報をエラーに含めない） */
export function parseWebInquiry(body: unknown): { ok: true; data: WebInquiry } | { ok: false; code: "VALIDATION_ERROR" | "CONSENT_REQUIRED"; issues: ValidationIssue[] } {
  const r = webInquirySchema.safeParse(body);
  if (!r.success) {
    return { ok: false, code: "VALIDATION_ERROR", issues: r.error.issues.slice(0, 30).map((i) => ({ path: i.path.join("."), message: i.message })) };
  }
  if (r.data.consent.privacyPolicyAgreed !== true) {
    return { ok: false, code: "CONSENT_REQUIRED", issues: [{ path: "consent.privacyPolicyAgreed", message: "個人情報の取扱いへの同意がない問い合わせは受け付けません" }] };
  }
  return { ok: true, data: r.data };
}

/** DB に渡す形（電話番号は E.164 に揃え、入力のままの番号は渡さない） */
export function toDbPayload(v: WebInquiry) {
  const { phone, ...customer } = v.customer;
  return { ...v, customer: { ...customer, phoneE164: phone ? normalizePhoneJp(phone) : null } };
}

/** キーの順番に左右されない JSON（同じ eventId の再送で中身が同じかを比べる） */
export function stableStringify(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(",")}]`;
  if (v && typeof v === "object") {
    return `{${Object.keys(v as Record<string, unknown>)
      .filter((k) => (v as Record<string, unknown>)[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify((v as Record<string, unknown>)[k])}`)
      .join(",")}}`;
  }
  return JSON.stringify(v ?? null);
}

export async function sha256Hex(text: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** API キーの形式：iegao_live_xxx / iegao_test_xxx（xxx は 43 文字の base64url） */
export const INQUIRY_KEY_RE = /^iegao_(live|test)_[A-Za-z0-9_-]{43}$/;

export function bearerKey(header: string | null): string | null {
  const m = /^Bearer\s+(\S+)$/i.exec(header ?? "");
  return m && INQUIRY_KEY_RE.test(m[1]) ? m[1] : null;
}

/** URL を画面表示用に短くする（ドメインは残しクエリは落とす） */
export function shortUrl(u: string | null | undefined) {
  if (!u) return null;
  try {
    const x = new URL(u);
    return `${x.hostname.replace(/^www\./, "")}${x.pathname === "/" ? "" : x.pathname}`;
  } catch {
    return u.slice(0, 80);
  }
}

/** 単価（円）。費用が未入力・分母 0 は null（＝未計測） */
export function unitCost(cost: number | null | undefined, n: number) {
  if (cost == null || n <= 0) return null;
  return Math.round(cost / n);
}
