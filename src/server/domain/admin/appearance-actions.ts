"use server";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { createSupabaseServer } from "@/lib/supabase/server";
import { authorize, AppError } from "@/server/auth/session";
import { appBrandSchema, type AppBrand } from "@/lib/app-brand";
import { navLayoutSchema, type NavLayout } from "@/components/layout/nav";

type R<T> = { ok: true; data: T } | { ok: false; error: string };

function fail(e: unknown): { ok: false; error: string } {
  if (e instanceof AppError) return { ok: false, error: e.message };
  if (e instanceof z.ZodError) return { ok: false, error: e.issues[0]?.message ?? "入力内容を確認してください" };
  const m = e instanceof Error ? e.message : String(e);
  if (m.includes("FORBIDDEN") || m.includes("row-level security")) return { ok: false, error: "権限がありません" };
  console.error("[appearance] action failed", m.slice(0, 120));
  return { ok: false, error: "処理に失敗しました" };
}

/** 画面・API・DB（call_rules の RLS は is_admin）の 3 層でシステム管理者のみ */
async function save(key: "app_brand" | "nav_layout", value: unknown, description: string) {
  const me = await authorize("admin.rules");
  if (!me.roles.includes("admin")) throw new AppError("FORBIDDEN", "アプリ名・メニューの変更はシステム管理者のみ可能です");
  const supabase = await createSupabaseServer();
  const { error } = await supabase
    .from("call_rules")
    .upsert({ key, value, description, updated_by: me.id, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) throw new Error(error.message);
  // サイドバーはすべての画面の共通レイアウトにあるため、全画面を作り直す
  revalidatePath("/", "layout");
}

export async function updateBrand(input: AppBrand): Promise<R<null>> {
  try {
    await save("app_brand", appBrandSchema.parse(input), "アプリの名前（管理者設定「アプリ名・メニューの並び」）");
    return { ok: true, data: null };
  } catch (e) {
    return fail(e);
  }
}

/** null を渡すと既定の並びに戻す */
export async function updateNavLayout(input: NavLayout | null): Promise<R<null>> {
  try {
    const v = input === null ? [] : navLayoutSchema.parse(input);
    await save("nav_layout", v, "サイドメニューの並び（空＝既定の並び）");
    return { ok: true, data: null };
  } catch (e) {
    return fail(e);
  }
}
