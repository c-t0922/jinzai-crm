import "server-only";
import { createClient } from "@supabase/supabase-js";
import { supabaseAnonKey, supabaseUrl } from "./env";

/** 未ログインの公開ページ用（DM の反応ページ）。セッションを持たず anon 権限のみ。許可された RPC だけ呼べる */
export function createSupabaseAnon() {
  return createClient(supabaseUrl(), supabaseAnonKey(), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
