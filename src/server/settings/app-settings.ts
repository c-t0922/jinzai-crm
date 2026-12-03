import "server-only";
import { cache } from "react";
import { createSupabaseServer } from "@/lib/supabase/server";
import { parseBrand, type AppBrand } from "@/lib/app-brand";
import { applyNavLayout, type NavGroup } from "@/components/layout/nav";

/**
 * 全画面の共通部分で使う設定を 1 回の問い合わせでまとめて読む（1 リクエスト内で共有）。
 * 未ログインでは RLS により app_brand の行だけが返る。
 */
const getShellSettings = cache(async (): Promise<Record<string, unknown>> => {
  try {
    const supabase = await createSupabaseServer();
    const { data } = await supabase.from("call_rules").select("key, value").in("key", ["app_brand", "nav_layout", "auto_logout_minutes"]);
    return Object.fromEntries((data ?? []).map((r) => [r.key, r.value]));
  } catch {
    return {};
  }
});

/** アプリ名（ログイン前の画面でも読む） */
export const getBrand = async (): Promise<AppBrand> => parseBrand((await getShellSettings()).app_brand);

/** 保存された並び（ログイン後のみ） */
export const getNav = async (): Promise<NavGroup[]> => applyNavLayout((await getShellSettings()).nav_layout);

/** 自動ログアウトの分（0 = 無効） */
export const getAutoLogoutMinutes = async (): Promise<number> => Number((await getShellSettings()).auto_logout_minutes ?? 0);
