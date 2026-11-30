"use server";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { createSupabaseServer } from "@/lib/supabase/server";
import { authorize, AppError } from "@/server/auth/session";
import { getKintoneReader, KintoneError, type KintoneReader } from "@/server/integrations/kintone";
import { lastIdOf, recordsToRows, type KintoneField } from "@/lib/import/kintone";
import { convertRow, TARGET_FIELDS, type ConsentRule, type ImportRow, type Mapping, type TargetField } from "@/lib/import/normalize";
import { maskPhone } from "@/lib/format";
import type { ImportBatchResult } from "./actions";

/**
 * kintone REST API からの顧客取り込み（P2-KTN-01）。
 *  ・kintone へは GET のみ（src/server/integrations/kintone/live.ts）。書き込み処理は存在しない。
 *  ・ブラウザが「次の 500 件」を 1 回ずつ順番に依頼し、サーバーが kintone から読み取って DB に反映する。
 *    個人情報はブラウザに送らない（画面には件数と伏せ字のサンプルのみ）。
 *  ・ログに個人情報を出さない（ジョブID・件数・kintone のエラーコードのみ）。
 */
type R<T> = { ok: true; data: T } | { ok: false; error: string };

function kintoneMessage(e: KintoneError): string {
  const c = `（kintone のエラー：${e.status} ${e.code}）`;
  if (e.status === 401 || e.code === "CB_WA01" || e.code === "GAIA_IA01") return `API トークンが正しくありません。コピーし直して設定してください${c}`;
  if (e.code === "GAIA_AP01" || e.status === 404) return `アプリが見つかりません。アプリ番号（URL の /k/ の後ろの数字）を確認してください${c}`;
  if (e.code === "CB_NO02" || e.code === "GAIA_NO01" || e.code === "GAIA_IA02") return `API トークンに「レコード閲覧」の権限がありません${c}`;
  if (e.status === 429 || e.code === "GAIA_TM12" || e.code === "CB_TO01") return `kintone が混み合っています。少し待ってから「続きから再開」してください${c}`;
  if (e.status === 403) return `kintone に接続できません。IP アドレス制限や Basic 認証が設定されている可能性があります${c}`;
  if (e.status >= 500) return `kintone 側の一時的なエラーです。少し待ってから「続きから再開」してください${c}`;
  return `kintone からの読み取りに失敗しました${c}`;
}

function fail(e: unknown): { ok: false; error: string } {
  if (e instanceof AppError) return { ok: false, error: e.message };
  if (e instanceof KintoneError) {
    console.error("[kintone-import] kintone error", e.status, e.code);
    return { ok: false, error: kintoneMessage(e) };
  }
  if (e instanceof z.ZodError) return { ok: false, error: "入力内容の形式が正しくありません" };
  if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) return { ok: false, error: "kintone の応答が遅いため中断しました。「続きから再開」してください" };
  const m = e instanceof Error ? e.message : String(e);
  if (m.includes("FORBIDDEN")) return { ok: false, error: "権限がありません" };
  if (m.includes("JOB_CLOSED")) return { ok: false, error: "この取り込みは終了しています" };
  if (m.includes("NOT_FOUND")) return { ok: false, error: "取り込みが見つかりません" };
  if (m.includes("VALIDATION")) return { ok: false, error: "入力内容を確認してください" };
  console.error("[kintone-import] failed", m.slice(0, 80).replace(/[^\x20-\x7e]/g, "?"));
  return { ok: false, error: "取り込みに失敗しました" };
}

function reader(): KintoneReader {
  const r = getKintoneReader();
  if (!r) throw new AppError("KINTONE_NOT_CONFIGURED", "kintone の接続設定（KINTONE_BASE_URL・KINTONE_APP_ID・KINTONE_API_TOKEN）がありません");
  return r;
}

// フィールド一覧は 5 分キャッシュ（kintone への読み取り回数を減らす）
let fieldCache: { at: number; key: string; data: { fields: KintoneField[]; blocked: string[] } } | null = null;
async function fieldsOf(r: KintoneReader) {
  const key = `${r.mode}:${r.appId}`;
  if (fieldCache && fieldCache.key === key && Date.now() - fieldCache.at < 5 * 60_000) return fieldCache.data;
  const data = await r.getFields();
  fieldCache = { at: Date.now(), key, data };
  return data;
}

export type KintoneInfo = {
  mode: "mock" | "live";
  appId: string;
  fields: KintoneField[];
  blocked: string[];
  total: number;
  lastJob: { id: string; status: string; resumeAfter: number | null; processed: number; total: number } | null;
};

/** 接続確認：フィールド一覧と件数（kintone への GET 2 回） */
export async function kintoneInspect(): Promise<R<KintoneInfo>> {
  try {
    await authorize("admin.integrations");
    const r = reader();
    const { fields, blocked } = await fieldsOf(r);
    const total = await r.count(0);
    const supabase = await createSupabaseServer();
    const { data: j } = await supabase.from("sync_jobs").select("id, status, resume_after, processed, total")
      .eq("source", "kintone_api").eq("source_app_id", r.appId).order("created_at", { ascending: false }).limit(1).maybeSingle();
    return {
      ok: true,
      data: {
        mode: r.mode, appId: r.appId, fields, blocked, total,
        lastJob: j ? { id: j.id, status: j.status, resumeAfter: j.resume_after, processed: j.processed ?? 0, total: j.total ?? 0 } : null,
      },
    };
  } catch (e) {
    return fail(e);
  }
}

const code = z.string().min(1).max(128);
const mappingSchema = z.partialRecord(z.enum(Object.keys(TARGET_FIELDS) as [TargetField, ...TargetField[]]), code);
const consentSchema = z.object({ code, granted: z.array(z.string().max(200)).max(50), denied: z.array(z.string().max(200)).max(50) }).nullable();
type KMapping = z.infer<typeof mappingSchema>;
type KConsent = z.infer<typeof consentSchema>;

/** フィールドコードでの対応付け → CSV と同じ「列番号」での対応付け。使えないフィールドは拒否 */
function plan(fields: KintoneField[], m: KMapping, consent: KConsent) {
  const allowed = new Set(fields.map((f) => f.code));
  const codes: string[] = [];
  const idx = (c: string) => {
    if (!allowed.has(c)) throw new AppError("VALIDATION", "取り込めないフィールドが指定されています");
    const i = codes.indexOf(c);
    return i >= 0 ? i : codes.push(c) - 1;
  };
  const map: Mapping = {};
  for (const [k, c] of Object.entries(m) as [TargetField, string | undefined][]) if (c && k !== "consent") map[k] = idx(c);
  if (map.recordId === undefined) throw new AppError("VALIDATION", "レコード番号を対応付けてください");
  if (map.fullName === undefined && map.lastName === undefined) throw new AppError("VALIDATION", "氏名または姓を対応付けてください");
  const rule: ConsentRule | null = consent && (consent.granted.length || consent.denied.length)
    ? { column: idx(consent.code), grantedValues: consent.granted, deniedValues: consent.denied } : null;
  return { codes, map, rule };
}

/** 利用許諾フィールドの値の候補（選択肢があればそれ、なければ先頭 500 件から） */
export async function kintoneConsentValues(fieldCode: string): Promise<R<string[]>> {
  try {
    await authorize("admin.integrations");
    const r = reader();
    const { fields } = await fieldsOf(r);
    const f = fields.find((x) => x.code === code.parse(fieldCode));
    if (!f) throw new AppError("VALIDATION", "取り込めないフィールドです");
    if (f.options?.length) return { ok: true, data: f.options };
    const recs = await r.getRecords(0, [f.code], 500);
    const vals = [...new Set(recordsToRows(recs, [f.code]).map((x) => x[0].trim()).filter(Boolean))].slice(0, 50);
    return { ok: true, data: vals };
  } catch (e) {
    return fail(e);
  }
}

export type KintonePreview = { checked: number; ok: number; bad: number; noPhone: number; granted: number; denied: number; reasons: [string, number][]; sample: ImportRow[] };

/** 先頭 500 件で変換を試す（DB には書かない） */
export async function kintonePreview(input: { mapping: KMapping; consent: KConsent }): Promise<R<KintonePreview>> {
  try {
    await authorize("admin.integrations");
    const r = reader();
    const { fields } = await fieldsOf(r);
    const p = plan(fields, mappingSchema.parse(input.mapping), consentSchema.parse(input.consent));
    const recs = await r.getRecords(0, p.codes, 500);
    const out: KintonePreview = { checked: recs.length, ok: 0, bad: 0, noPhone: 0, granted: 0, denied: 0, reasons: [], sample: [] };
    const reasons = new Map<string, number>();
    for (const row of recordsToRows(recs, p.codes)) {
      const c = convertRow(row, p.map, p.rule);
      if (!c.ok) {
        out.bad++;
        reasons.set(c.reason, (reasons.get(c.reason) ?? 0) + 1);
        continue;
      }
      out.ok++;
      if (!c.row.phones.length) out.noPhone++;
      if (c.row.consent === "granted") out.granted++;
      if (c.row.consent === "denied") out.denied++;
      for (const w of c.warnings) if (!w.startsWith("有効な電話番号なし")) reasons.set(w, (reasons.get(w) ?? 0) + 1);
      // 画面に出すのは伏せ字の電話のみ（メールは送らない）
      if (out.sample.length < 5) out.sample.push({ ...c.row, email: null, phones: c.row.phones.map(maskPhone) });
    }
    out.reasons = [...reasons.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
    return { ok: true, data: out };
  } catch (e) {
    return fail(e);
  }
}

const startSchema = z.object({ afterId: z.number().int().min(0), consentBasis: z.string().trim().min(5).max(300).nullable() });

/** 取り込み開始（afterId より後ろの件数を数えてジョブを作る） */
export async function kintoneImportStart(input: z.input<typeof startSchema>): Promise<R<{ jobId: string; total: number }>> {
  try {
    await authorize("admin.integrations");
    const p = startSchema.parse(input);
    const r = reader();
    const total = await r.count(p.afterId);
    const supabase = await createSupabaseServer();
    const { data, error } = await supabase.rpc("import_start_source", {
      p_source: "kintone_api", p_app: r.appId, p_total: total, p_consent_basis: p.consentBasis,
    });
    if (error) throw new Error(error.message);
    return { ok: true, data: { jobId: data as string, total } };
  } catch (e) {
    return fail(e);
  }
}

const stepSchema = z.object({
  jobId: z.uuid(),
  afterId: z.number().int().min(0),
  limit: z.number().int().min(50).max(500),
  mapping: mappingSchema,
  consent: consentSchema,
});
export type KintoneStep = { result: ImportBatchResult; fetched: number; lastId: number | null; done: boolean; failures: { recordId: string; reason: string }[] };

/** 次の limit 件を kintone から読み取り、DB に反映する（1 回の呼び出しで kintone への GET は 1 回） */
export async function kintoneImportStep(input: z.input<typeof stepSchema>): Promise<R<KintoneStep>> {
  try {
    await authorize("admin.integrations");
    const s = stepSchema.parse(input);
    const r = reader();
    const { fields } = await fieldsOf(r);
    const p = plan(fields, s.mapping, s.consent);
    const recs = await r.getRecords(s.afterId, p.codes, s.limit);
    const lastId = lastIdOf(recs);
    const rows: ImportRow[] = [];
    const errors: { recordId: string; code: string; message: string }[] = [];
    for (const row of recordsToRows(recs, p.codes)) {
      const c = convertRow(row, p.map, p.rule);
      if (c.ok) rows.push(c.row);
      else errors.push({ recordId: (row[p.map.recordId!] ?? "").trim().slice(0, 64), code: "invalid_row", message: c.reason });
    }
    const supabase = await createSupabaseServer();
    let result: ImportBatchResult = { inserted: 0, updated: 0, granted: 0, denied: 0, duplicates: 0, errors: 0 };
    if (recs.length) {
      const { data, error } = await supabase.rpc("import_contacts", { p_job: s.jobId, p_rows: rows, p_errors: errors });
      if (error) throw new Error(error.message);
      result = data as ImportBatchResult;
      if (lastId !== null) {
        const { error: e2 } = await supabase.rpc("import_set_resume", { p_job: s.jobId, p_after: lastId });
        if (e2) throw new Error(e2.message);
      }
    }
    return {
      ok: true,
      data: { result, fetched: recs.length, lastId, done: recs.length < s.limit, failures: errors.map((e) => ({ recordId: e.recordId, reason: e.message })) },
    };
  } catch (e) {
    return fail(e);
  }
}

export async function kintoneImportFinish(jobId: string, status: "completed" | "canceled" | "failed"): Promise<R<null>> {
  try {
    await authorize("admin.integrations");
    const supabase = await createSupabaseServer();
    const { error } = await supabase.rpc("import_finish", { p_job: z.uuid().parse(jobId), p_status: z.enum(["completed", "canceled", "failed"]).parse(status) });
    if (error) throw new Error(error.message);
    revalidatePath("/admin/import");
    revalidatePath("/admin/consents");
    return { ok: true, data: null };
  } catch (e) {
    return fail(e);
  }
}
