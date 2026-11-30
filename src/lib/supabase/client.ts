"use client";
import { createBrowserClient } from "@supabase/ssr";

/**
 * ブラウザ用クライアント。接続先はルートレイアウトが実行時の環境変数から書き出す
 * <meta name="supabase-url"> / <meta name="supabase-anon-key"> を読む（anon キーは公開前提の鍵）。
 * ビルド時に NEXT_PUBLIC_* が渡されていればそれを優先する。
 */
export function createSupabaseBrowser() {
  const meta = (name: string) => document.querySelector<HTMLMetaElement>(`meta[name="${name}"]`)?.content ?? "";
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || meta("supabase-url");
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || meta("supabase-anon-key");
  return createBrowserClient(url, key);
}
