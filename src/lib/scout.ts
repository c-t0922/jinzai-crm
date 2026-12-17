/**
 * 朝のスカウトSMS自動配信・本日の架電（P1-SCOUT。2026-12-17 社長の統合実装指示書）の共通定義。
 * 画面・サーバー・ジョブで同じものを使う。純粋関数のみ（単体テスト対象）。
 */
import { z } from "zod";
import { replyUrls } from "./dm-email";
import { smsSegments } from "./dm-sms";
import type { FilterNode } from "./filter-schema";

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/** 架電の優先ランクに使う行動（シグナル） */
export const SIGNALS = [
  "reply_interview", "reply_diagnosis", "form_submit", "callback",
  "lp_multi", "diagnosis_done", "form_start",
  "lp_once", "diagnosis_start", "cta_click",
] as const;
export type Signal = (typeof SIGNALS)[number];

export const SIGNAL_LABEL: Record<Signal, string> = {
  reply_interview: "キャリア面談希望の返信",
  reply_diagnosis: "市場価値診断希望の返信",
  form_submit: "予約・フォーム送信済み",
  callback: "折り返し・電話希望",
  lp_multi: "LPに複数回アクセス",
  diagnosis_done: "市場価値診断を完了",
  form_start: "予約フォームを入力開始",
  lp_once: "LPにアクセス",
  diagnosis_start: "診断を開始（未完了）",
  cta_click: "ボタン（CTA）をクリック",
};

export const RANKS = ["S", "A", "B", "C"] as const;
export type Rank = (typeof RANKS)[number] | "X";

export const RANK_META: Record<Rank, { label: string; tone: string; hint: string }> = {
  S: { label: "S", tone: "bg-rose-600 text-white", hint: "最優先（面談・診断・折り返し希望、予約済み）" },
  A: { label: "A", tone: "bg-amber-500 text-white", hint: "関心が高い（複数回アクセス・診断完了・予約入力）" },
  B: { label: "B", tone: "bg-sky-600 text-white", hint: "関心あり（LPアクセス・ボタン）" },
  C: { label: "C", tone: "bg-slate-200 text-slate-700", hint: "通常架電（SMS送信済み・反応なし）" },
  X: { label: "外", tone: "bg-slate-100 text-slate-400 ring-1 ring-slate-200", hint: "対象外" },
};

export const rankRulesSchema = z.object({
  multi_visit: z.number().int().min(2).max(20),
  S: z.array(z.enum(SIGNALS)).max(SIGNALS.length),
  A: z.array(z.enum(SIGNALS)).max(SIGNALS.length),
  B: z.array(z.enum(SIGNALS)).max(SIGNALS.length),
});
export type RankRules = z.infer<typeof rankRulesSchema>;

export const DEFAULT_RANK_RULES: RankRules = {
  multi_visit: 2,
  S: ["reply_interview", "reply_diagnosis", "form_submit", "callback"],
  A: ["lp_multi", "diagnosis_done", "form_start"],
  B: ["lp_once", "diagnosis_start", "cta_click"],
};

/** 画面で選んだ抽出条件（ここから架電リストと同じ形式の条件 filter を作る） */
export const targetingSchema = z.object({
  prefs: z.array(z.string().max(10)).max(47),
  ageMin: z.number().int().min(15).max(99).nullable(),
  ageMax: z.number().int().min(15).max(99).nullable(),
  employment: z.array(z.string().max(30)).max(10),
  income: z.array(z.string().max(20)).max(10),
  inquiryWithinDays: z.number().int().min(1).max(36500).nullable(),
  inquiryOlderDays: z.number().int().min(0).max(36500).nullable(),
});
export type Targeting = z.infer<typeof targetingSchema>;
export const EMPTY_TARGETING: Targeting = { prefs: [], ageMin: null, ageMax: null, employment: [], income: [], inquiryWithinDays: null, inquiryOlderDays: null };

export const scoutSettingsSchema = z.object({
  enabled: z.boolean(),
  paused: z.boolean(),
  emergency_stop: z.boolean(),
  start: hhmm,
  end: hhmm,
  weekdays: z.array(z.number().int().min(1).max(7)).max(7),
  daily_count: z.number().int().min(0).max(5000),
  interval_seconds: z.number().int().min(0).max(3600),
  targeting: targetingSchema.optional(),
  templates: z.array(z.object({ id: z.uuid(), weight: z.number().int().min(0).max(100) })).max(10),
  lp_variant: z.union([z.literal(1), z.literal(2)]),
  carry_over: z.boolean(),
  reserve_per_device: z.number().int().min(0).max(500),
  overrides: z.array(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), count: z.number().int().min(0).max(5000) })).max(60),
  call_window: z.object({ start: hhmm, end: hhmm }),
  rank_rules: rankRulesSchema,
  voicemail: z.object({
    enabled: z.boolean(),
    result_codes: z.array(z.string().max(40)).min(1).max(5),
    use_caller_name: z.boolean(),
    sender_name: z.string().trim().max(20),
    start_hour: z.number().int().min(0).max(23),
    end_hour: z.number().int().min(1).max(24),
    templates: z.array(z.object({ id: z.uuid(), weight: z.number().int().min(0).max(100) })).max(5),
  }),
  max_sms_per_contact: z.number().int().min(1).max(50),
  max_calls_per_contact: z.number().int().min(1).max(30),
  recall_min_hours: z.number().int().min(0).max(168),
  sms_unit_price: z.number().min(0).max(100),
  service_name: z.string().trim().max(30).optional(),
  app_origin: z.string().max(200).nullable().optional(),
})
  .refine((v) => v.start < v.end, { message: "配信開始は終了より前にしてください", path: ["end"] })
  .refine((v) => v.voicemail.start_hour < v.voicemail.end_hour, { message: "留守電SMSの時間帯を確認してください", path: ["voicemail"] });
export type ScoutSettings = z.infer<typeof scoutSettingsSchema>;

export const DEFAULT_SCOUT_SETTINGS: ScoutSettings = {
  enabled: false, paused: false, emergency_stop: false,
  start: "07:00", end: "09:00", weekdays: [1, 2, 3, 4, 5], daily_count: 150, interval_seconds: 0,
  targeting: EMPTY_TARGETING, templates: [], lp_variant: 1, carry_over: true, reserve_per_device: 0, overrides: [],
  call_window: { start: "11:00", end: "13:00" }, rank_rules: DEFAULT_RANK_RULES,
  voicemail: { enabled: true, result_codes: ["voicemail"], use_caller_name: true, sender_name: "西島", start_hour: 9, end_hour: 20, templates: [] },
  max_sms_per_contact: 5, max_calls_per_contact: 6, recall_min_hours: 3, sms_unit_price: 0, service_name: "IEGAOキャリア", app_origin: null,
};

/** DB の値（欠けている項目がある）を既定値で埋める */
export function normalizeScoutSettings(raw: unknown): ScoutSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const merged = {
    ...DEFAULT_SCOUT_SETTINGS, ...r,
    call_window: { ...DEFAULT_SCOUT_SETTINGS.call_window, ...((r.call_window as object) ?? {}) },
    rank_rules: { ...DEFAULT_RANK_RULES, ...((r.rank_rules as object) ?? {}) },
    voicemail: { ...DEFAULT_SCOUT_SETTINGS.voicemail, ...((r.voicemail as object) ?? {}) },
    targeting: { ...EMPTY_TARGETING, ...((r.targeting as object) ?? {}) },
  };
  const p = scoutSettingsSchema.safeParse(merged);
  return p.success ? p.data : { ...DEFAULT_SCOUT_SETTINGS, ...(merged as Partial<ScoutSettings>) } as ScoutSettings;
}

/** エリア（指示書 5 章：東京・関東・関西・名古屋・九州など） */
export const REGIONS: { key: string; label: string; prefs: string[] }[] = [
  { key: "tokyo", label: "東京", prefs: ["東京都"] },
  { key: "kanto", label: "関東（東京以外）", prefs: ["神奈川県", "埼玉県", "千葉県", "茨城県", "栃木県", "群馬県"] },
  { key: "nagoya", label: "名古屋・東海", prefs: ["愛知県", "岐阜県", "三重県", "静岡県"] },
  { key: "kansai", label: "関西", prefs: ["大阪府", "京都府", "兵庫県", "奈良県", "滋賀県", "和歌山県"] },
  { key: "kyushu", label: "九州・沖縄", prefs: ["福岡県", "佐賀県", "長崎県", "熊本県", "大分県", "宮崎県", "鹿児島県", "沖縄県"] },
  { key: "hokkaido_tohoku", label: "北海道・東北", prefs: ["北海道", "青森県", "岩手県", "宮城県", "秋田県", "山形県", "福島県"] },
  { key: "koshinetsu", label: "北陸・甲信越", prefs: ["新潟県", "富山県", "石川県", "福井県", "山梨県", "長野県"] },
  { key: "chugoku_shikoku", label: "中国・四国", prefs: ["鳥取県", "島根県", "岡山県", "広島県", "山口県", "徳島県", "香川県", "愛媛県", "高知県"] },
];

export function regionOf(pref: string | null | undefined) {
  if (!pref) return null;
  return REGIONS.find((r) => r.prefs.includes(pref)) ?? null;
}

/** 画面の抽出条件 → 架電リストと同じ形式の条件（DB の compile_filter で使う）。条件なしは null */
export function targetingToFilter(t: Targeting): FilterNode | null {
  const rules: FilterNode["rules"] = [];
  if (t.prefs.length) rules.push({ field: "area_pref", operator: "in", value: t.prefs });
  if (t.ageMin !== null) rules.push({ field: "age", operator: "gte", value: t.ageMin });
  if (t.ageMax !== null) rules.push({ field: "age", operator: "lte", value: t.ageMax });
  if (t.employment.length) rules.push({ field: "employment", operator: "in", value: t.employment });
  if (t.income.length) rules.push({ field: "income_band", operator: "in", value: t.income });
  if (t.inquiryWithinDays !== null) rules.push({ field: "first_inquiry_at", operator: "within_days", value: t.inquiryWithinDays });
  if (t.inquiryOlderDays !== null && t.inquiryOlderDays > 0) rules.push({ field: "first_inquiry_at", operator: "older_than_days", value: t.inquiryOlderDays });
  return rules.length ? { op: "and", rules } : null;
}

/** 本文で使える差し込み（指示書 6 章） */
export const SCOUT_PLACEHOLDERS = ["{姓}", "{氏名}", "{URL}", "{サービス名}", "{担当者}", "{配信停止}"] as const;
export const OPT_OUT_NOTICE = "配信停止は「停止」と返信";

function fill(t: string, key: string, v: string) {
  return t.split(key).join(v);
}

/**
 * スカウト SMS の全文。差し込みを置き換え、リンク（{URL} が無ければ最後に）・配信停止の案内・送信者名を必ず付ける
 * （文字数を理由に省略しない。特定電子メール法の送信者表示）。
 */
export function buildScoutSms(input: {
  body: string; lastName: string | null; fullName?: string | null; origin: string; token: string;
  serviceName?: string; callerName?: string; senderName: string;
}) {
  const url = replyUrls(input.origin, input.token).reply;
  const last = (input.lastName ?? "").trim() || "お客";
  let t = input.body.trim();
  t = fill(t, "{姓}", last);
  t = fill(t, "{氏名}", (input.fullName ?? "").replace(/\s+/g, "").trim() || last);
  t = fill(t, "{サービス名}", input.serviceName?.trim() || "IEGAOキャリア");
  t = fill(t, "{担当者}", input.callerName?.trim() || "担当");
  const hasUrl = t.includes("{URL}");
  t = fill(t, "{URL}", url);
  const hasStop = t.includes("{配信停止}");
  t = fill(t, "{配信停止}", OPT_OUT_NOTICE);
  const lines = [t];
  if (!hasUrl) lines.push(url);
  if (!hasStop) lines.push(OPT_OUT_NOTICE);
  const sender = input.senderName.trim();
  if (sender && !t.includes(sender)) lines.push(sender);
  return lines.join("\n");
}

/** 留守電 SMS の全文（{担当者} は架電した人の姓、または代理の案内）。配信停止の案内・送信者名を付ける */
export function buildVoicemailSms(input: { body: string; lastName: string | null; callerName: string; senderName: string; serviceName?: string }) {
  let t = input.body.trim();
  t = fill(t, "{姓}", (input.lastName ?? "").trim() || "お客");
  t = fill(t, "{担当者}", input.callerName.trim() || "担当");
  t = fill(t, "{サービス名}", input.serviceName?.trim() || "IEGAOキャリア");
  const hasStop = t.includes("{配信停止}");
  t = fill(t, "{配信停止}", OPT_OUT_NOTICE);
  t = t.replace(/\{URL\}\n?/g, "");
  const lines = [t];
  if (!hasStop) lines.push(OPT_OUT_NOTICE);
  const sender = input.senderName.trim();
  if (sender && !t.includes(sender)) lines.push(sender);
  return lines.join("\n");
}

/**
 * 留守電 SMS の名乗り。架電した人の姓を使う（西島さん以外がかけたときに「西島です」と名乗らない）。
 * 固定の名前にする設定で、架電した人が別人なら「〇〇（西島の代理）」とする。
 */
export function voicemailCallerName(opts: { useCallerName: boolean; fixedName: string; callerFullName: string }) {
  const callerLast = opts.callerFullName.trim().split(/[\s　]+/)[0] ?? "";
  if (opts.useCallerName || !opts.fixedName.trim()) return callerLast || opts.fixedName.trim() || "担当";
  if (!callerLast || opts.callerFullName.includes(opts.fixedName.trim())) return opts.fixedName.trim();
  return `${callerLast}（${opts.fixedName.trim()}の代理）`;
}

/** 文字数・通数・費用の目安 */
export function smsCost(text: string, unitPrice: number) {
  const chars = [...text].length;
  const segments = smsSegments(text);
  return { chars, segments, yen: Math.round(segments * unitPrice * 100) / 100 };
}

/** 日本時間の日付・分・曜日（1=月〜7=日） */
export function jstNow(d = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", weekday: "short", hourCycle: "h23" }).formatToParts(d);
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const wd = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(g("weekday")) + 1;
  return { date: `${g("year")}-${g("month")}-${g("day")}`, minutes: Number(g("hour")) * 60 + Number(g("minute")), weekday: wd };
}

export function toMinutes(hm: string) {
  const [h, m] = hm.split(":").map(Number);
  return h * 60 + m;
}

/**
 * 1 回（1 分ごと）に送る人数。間隔の設定があればその速さ、無ければ終了時刻までに残りを均等に。
 * 1 回の上限は 10 通（端末の迷惑判定・サーバーの処理時間を避ける）。
 */
export function pacePerTick(remaining: number, minutesLeft: number, intervalSeconds: number) {
  if (remaining <= 0) return 0;
  const n = intervalSeconds > 0 ? Math.max(1, Math.floor(60 / intervalSeconds)) : Math.ceil(remaining / Math.max(1, minutesLeft));
  return Math.min(10, remaining, Math.max(1, n));
}

/** その日に配信するか・何件か（予約配信の上書きを含む） */
export function plannedCount(s: Pick<ScoutSettings, "weekdays" | "daily_count" | "overrides">, date: string, weekday: number) {
  const ov = s.overrides.find((o) => o.date === date);
  if (ov) return ov.count;
  return s.weekdays.includes(weekday) ? s.daily_count : 0;
}

/** 本日の架電の一覧の種類（指示書 16 章） */
export const SCOUT_VIEWS = [
  { key: "today", label: "本日の新規" },
  { key: "backlog", label: "前日以前の未架電" },
  { key: "recall", label: "再架電予定" },
  { key: "callback", label: "折り返し・予約" },
  { key: "interview", label: "キャリア面談希望" },
  { key: "diagnosis", label: "市場価値診断希望" },
  { key: "done", label: "対応完了" },
  { key: "excluded", label: "営業対象外" },
  { key: "errors", label: "送信エラー" },
] as const;
export type ScoutView = (typeof SCOUT_VIEWS)[number]["key"];

export const EXCLUDE_LABEL: Record<string, string> = {
  not_found: "顧客なし", no_consent: "利用目的・同意未確認", refused: "架電拒否", opted_out: "配信停止",
  not_interested: "興味なし", review: "返信の確認待ち", invalid_phone: "電話番号不通", intent_no: "転職意向なし",
  invalid_number: "電話番号不通", out_of_scope: "営業対象外", complaint: "クレーム", sms_stop: "配信停止", consent_unknown: "利用許諾未確認",
};

export const SEND_ERROR_LABEL: Record<string, string> = {
  not_eligible: "送信直前の確認で対象外（許諾・停止・番号）", recently_sent: "最近ほかのDMを送った", no_phone: "携帯番号なし",
  unknown_timeout: "結果不明（再送しない）", network: "通信エラー", no_device: "端末なし", http_429: "送信が多すぎる（端末側）",
  contact_limit: "送信回数の上限", not_interested: "興味なし", opted_out: "配信停止", review: "返信の確認待ち", refused: "架電拒否",
  no_consent: "同意未確認", invalid_phone: "番号不通",
};

export const RUN_ISSUE_LABEL: Record<string, string> = {
  daily_limit: "端末の1日の送信上限に達しています",
  paused: "一時停止中です",
  emergency_stop: "緊急停止中です",
  no_provider: "SMSの送信設定（端末・配信会社）がありません",
  sender_not_set: "送信者名が未設定です（DM配信の設定）",
  disabled: "自動配信がオフです",
  busy: "ほかの処理が送信中です",
  no_targets: "条件に合う配信対象がいません",
  override_zero: "予約配信で「配信しない日」にしています",
  no_origin: "専用ページの URL が決まっていません（管理者が「自動配信の設定」を一度保存してください）",
  mode_changed: "その日の途中でテスト/本番の送信方法が変わったため止めています（翌日から新しい方法で送ります）",
};
