import "server-only";
import { cache } from "react";
import { createSupabaseServer } from "@/lib/supabase/server";
import { parseBrand, type AppBrand } from "@/lib/app-brand";
import { applyNavLayout, type NavGroup } from "@/components/layout/nav";

/** アプリ名（ログイン前の画面でも読む。call_rules の app_brand だけは匿名でも読める RLS） */
export const getBrand = cache(async (): Promise<AppBrand> => {
  try {
    const supabase = await createSupabaseServer();
    const { data } = await supabase.from("call_rules").select("value").eq("key", "app_brand").maybeSingle();
    return parseBrand(data?.value);
  } catch {
    return parseBrand(null);
  }
});

/** 保存された並び（ログイン後のみ） */
export const getNav = cache(async (): Promise<NavGroup[]> => {
  const supabase = await createSupabaseServer();
  const { data } = await supabase.from("call_rules").select("value").eq("key", "nav_layout").maybeSingle();
  return applyNavLayout(data?.value);
});
