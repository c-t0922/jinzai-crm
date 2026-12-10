import { NextResponse } from "next/server";
import { z } from "zod";
import { createSupabaseAnon } from "@/lib/supabase/anon";
import { addDaysJst, todayJst } from "@/lib/format";
import { KPI_SHEET_KEY_RE, KPI_SHEET_MAX_DAYS } from "@/lib/kpi-sheet";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const bodySchema = z.object({ key: z.string().regex(KPI_SHEET_KEY_RE), from: date.optional(), to: date.optional() });

/**
 * P2-KPI-01 スプレッドシート（Apps Script）が毎晩 KPI を取りに来る。返すのは日ごとの集計値だけ（個人情報なし）。
 * 合言葉は本文で受け取り（URL に載せない＝アクセスログに残さない）、DB 側でハッシュ照合する。
 */
export async function POST(req: Request) {
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const yesterday = addDaysJst(todayJst(), -1);
  const to = parsed.data.to ?? yesterday;
  const from = parsed.data.from ?? to;
  if (from > to || addDaysJst(from, KPI_SHEET_MAX_DAYS - 1) < to) return NextResponse.json({ ok: false, error: "range" }, { status: 400 });

  const { data, error } = await createSupabaseAnon().rpc("kpi_sheet_daily", { p_key: parsed.data.key, p_from: from, p_to: to });
  if (error) {
    console.error("[kpi-sheet] failed", error.code);
    return NextResponse.json({ ok: false, error: "server" }, { status: 500 });
  }
  const r = data as { ok: boolean; error?: string };
  if (!r.ok) return NextResponse.json(r, { status: r.error === "unauthorized" ? 401 : 400 });
  return NextResponse.json(r, { headers: { "Cache-Control": "no-store" } });
}
