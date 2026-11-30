import "server-only";
import { createClient } from "@supabase/supabase-js";

/** 未ログインの公開ページ用（DM の反応ページ）。セッションを持たず anon 権限のみ。許可された RPC だけ呼べる */
export function createSupabaseAnon() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
