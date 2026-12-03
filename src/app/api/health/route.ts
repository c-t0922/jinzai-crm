import { NextResponse } from "next/server";
import { supabaseAnonKey, supabaseUrl } from "@/lib/supabase/env";

export const dynamic = "force-dynamic";

/**
 * 死活監視用（ログイン不要）。アプリが動いていて、データベース（PostgREST）に届くかだけを返す。
 * 個人情報・件数などは返さない。
 */
export async function GET() {
  const started = Date.now();
  let db = false;
  try {
    const res = await fetch(`${supabaseUrl()}/rest/v1/`, {
      headers: { apikey: supabaseAnonKey() },
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    db = res.status < 500;
  } catch {
    db = false;
  }
  return NextResponse.json(
    { ok: db, db, ms: Date.now() - started },
    { status: db ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
