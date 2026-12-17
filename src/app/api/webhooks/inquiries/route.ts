import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseAnon } from "@/lib/supabase/anon";
import {
  bearerKey,
  parseWebInquiry,
  sha256Hex,
  stableStringify,
  toDbPayload,
  WEB_INQUIRY_MAX_BYTES,
  type ValidationIssue,
} from "@/lib/web-inquiry";

/**
 * P4-01 外部 HP・LP・記事メディア（Codex 側）からの問い合わせ受信。仕様は shared/API_CONTRACT.md。
 *  - 送信元サーバーから呼ぶ（ブラウザから直接は呼ばせない：Origin 付きは拒否・CORS も返さない）
 *  - 認証は Authorization: Bearer <API キー>。キーは DB 側でハッシュ照合する
 *  - eventId で二重登録を防ぐ（同じ eventId・同じ中身の再送は前回の結果を返す）
 *  - 受け取ったら先に受付箱へ保存してから処理するため、2xx を返したものは消えない
 *  - 個人情報（氏名・電話・メール・本文）はログに出さない
 */
type ErrorCode =
  | "UNSUPPORTED_MEDIA_TYPE"
  | "PAYLOAD_TOO_LARGE"
  | "INVALID_JSON"
  | "VALIDATION_ERROR"
  | "CONSENT_REQUIRED"
  | "UNAUTHENTICATED"
  | "BROWSER_NOT_ALLOWED"
  | "IDEMPOTENCY_CONFLICT"
  | "INTERNAL_ERROR";

const MESSAGES: Record<ErrorCode, string> = {
  UNSUPPORTED_MEDIA_TYPE: "Content-Type は application/json にしてください",
  PAYLOAD_TOO_LARGE: "本文が大きすぎます（64KB まで）",
  INVALID_JSON: "本文を JSON として読めません",
  VALIDATION_ERROR: "項目の形式が正しくありません",
  CONSENT_REQUIRED: "個人情報の取扱いへの同意がありません",
  UNAUTHENTICATED: "API キーが無効です",
  BROWSER_NOT_ALLOWED: "ブラウザから直接は送信できません。送信元のサーバーから送ってください",
  IDEMPOTENCY_CONFLICT: "同じ eventId で異なる内容が送られました",
  INTERNAL_ERROR: "一時的に受け付けられませんでした。時間をおいて同じ eventId で再送してください",
};

function err(status: number, code: ErrorCode, requestId: string, details?: ValidationIssue[], retryAfter?: number) {
  return NextResponse.json(
    { error: { code, message: MESSAGES[code], ...(details ? { details } : {}) }, requestId },
    { status, headers: { "Cache-Control": "no-store", ...(retryAfter ? { "Retry-After": String(retryAfter) } : {}) } },
  );
}

type ReceiveResult =
  | { ok: false; error: "UNAUTHENTICATED" | "IDEMPOTENCY_CONFLICT" | "VALIDATION_ERROR" }
  | { ok: true; status: "created" | "duplicate" | "queued"; inquiryId: string | null; contactId: string | null; test: boolean };

export async function POST(req: NextRequest) {
  const requestId = crypto.randomUUID();
  if (req.headers.get("origin")) return err(403, "BROWSER_NOT_ALLOWED", requestId);
  if (!(req.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return err(415, "UNSUPPORTED_MEDIA_TYPE", requestId);
  const key = bearerKey(req.headers.get("authorization"));
  if (!key) return err(401, "UNAUTHENTICATED", requestId);

  const len = Number(req.headers.get("content-length") ?? "0");
  if (len > WEB_INQUIRY_MAX_BYTES) return err(413, "PAYLOAD_TOO_LARGE", requestId);
  const text = await req.text();
  if (new TextEncoder().encode(text).byteLength > WEB_INQUIRY_MAX_BYTES) return err(413, "PAYLOAD_TOO_LARGE", requestId);
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return err(400, "INVALID_JSON", requestId);
  }

  const supabase = createSupabaseAnon();
  const parsed = parseWebInquiry(body);
  if (!parsed.ok) {
    // キーが正しければ、形式エラーの本文も受付箱に残す（管理者が中身を確認して対応できるように。30 日で削除）
    const eventId = typeof (body as { eventId?: unknown })?.eventId === "string" ? String((body as { eventId: string }).eventId).slice(0, 100) : null;
    // 同意が無いもの（CONSENT_REQUIRED）は個人情報を保存しない（キーの確認だけ行う）
    const keep = parsed.code === "VALIDATION_ERROR";
    const { data, error } = await supabase.rpc("web_inquiry_reject", {
      p_key: key,
      p_event_id: keep ? eventId : null,
      p_payload: keep && body && typeof body === "object" && !Array.isArray(body) ? body : {},
      p_payload_hash: await sha256Hex(stableStringify(keep ? body : {})),
      p_errors: parsed.issues,
    });
    if (error) console.error("[inquiries] reject failed", error.code, requestId);
    if ((data as { error?: string } | null)?.error === "UNAUTHENTICATED") return err(401, "UNAUTHENTICATED", requestId);
    return err(400, parsed.code, requestId, parsed.issues);
  }

  const payload = toDbPayload(parsed.data);
  const { data, error } = await supabase.rpc("web_inquiry_receive", {
    p_key: key,
    p_event_id: parsed.data.eventId,
    p_payload: payload,
    p_payload_hash: await sha256Hex(stableStringify(payload)),
  });
  if (error) {
    console.error("[inquiries] receive failed", error.code, requestId);
    return err(500, "INTERNAL_ERROR", requestId, undefined, 30);
  }
  const r = data as ReceiveResult;
  if (!r.ok) {
    if (r.error === "UNAUTHENTICATED") return err(401, "UNAUTHENTICATED", requestId);
    if (r.error === "IDEMPOTENCY_CONFLICT") return err(409, "IDEMPOTENCY_CONFLICT", requestId);
    return err(400, "VALIDATION_ERROR", requestId);
  }
  const status = r.status === "created" ? 201 : r.status === "duplicate" ? 200 : 202;
  return NextResponse.json(
    { status: r.status, inquiryId: r.inquiryId, test: r.test, requestId },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}
