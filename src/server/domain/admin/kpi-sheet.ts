"use server";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { createSupabaseServer } from "@/lib/supabase/server";
import { authorize, AppError } from "@/server/auth/session";
import { kpiSheetScript } from "@/lib/kpi-sheet";

type R<T> = { ok: true; data: T } | { ok: false; error: string };

function fail(e: unknown): { ok: false; error: string } {
  if (e instanceof AppError) return { ok: false, error: e.message };
  const m = e instanceof Error ? e.message : String(e);
  if (m.includes("FORBIDDEN")) return { ok: false, error: "権限がありません" };
  console.error("[kpi-sheet] action failed", m.slice(0, 120));
  return { ok: false, error: "処理に失敗しました" };
}

async function siteOrigin() {
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
}

/**
 * P2-KPI-01 合言葉を発行して、スプレッドシートに貼るコードを返す。
 * 合言葉は推測できない乱数で、DB にはハッシュだけを残す（画面に出すのはこの 1 回だけ）。発行し直すと古い合言葉は使えなくなる。
 */
export async function issueKpiSheetKey(): Promise<R<{ script: string }>> {
  try {
    await authorize("admin.integrations");
    const key = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
    const hash = Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(key))).toString("hex");
    const supabase = await createSupabaseServer();
    const { error } = await supabase.rpc("kpi_sheet_key_set", { p_key_hash: hash });
    if (error) throw new Error(error.message);
    revalidatePath("/admin/kpi-sheet");
    return { ok: true, data: { script: kpiSheetScript(`${await siteOrigin()}/api/webhooks/kpi-sheet`, key) } };
  } catch (e) {
    return fail(e);
  }
}

/** 書き出しを止める（合言葉を無効にする） */
export async function stopKpiSheet(): Promise<R<null>> {
  try {
    await authorize("admin.integrations");
    const supabase = await createSupabaseServer();
    const { error } = await supabase.rpc("kpi_sheet_key_clear");
    if (error) throw new Error(error.message);
    revalidatePath("/admin/kpi-sheet");
    return { ok: true, data: null };
  } catch (e) {
    return fail(e);
  }
}
