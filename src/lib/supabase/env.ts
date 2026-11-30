// Supabase の接続先（URL・anon キー）を実行時の環境変数から読む。
// NEXT_PUBLIC_* はビルド時に埋め込まれるため、Cloudflare では実行時の SUPABASE_URL / SUPABASE_ANON_KEY を優先する
// （ビルドに鍵を渡さずに済み、鍵の差し替えも再ビルド不要）。ローカル開発は従来どおり NEXT_PUBLIC_* で動く。
export function supabaseUrl(): string {
  return process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL || "";
}

export function supabaseAnonKey(): string {
  return process.env.SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || "";
}
