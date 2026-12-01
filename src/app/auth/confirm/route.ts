import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createSupabaseServer } from "@/lib/supabase/server";

/**
 * 招待・パスワード再設定メールのリンク先。
 * メールテンプレートは `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=invite`（再設定は type=recovery）。
 * 確認できたらパスワード設定画面へ進む。
 */
const TYPES: EmailOtpType[] = ["invite", "recovery", "email", "signup", "magiclink"];

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const tokenHash = sp.get("token_hash");
  const type = sp.get("type") as EmailOtpType | null;
  const code = sp.get("code");
  if (code) {
    // パスワード再設定（PKCE）。同じブラウザで依頼した場合のみ成立する
    const supabase = await createSupabaseServer();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    return go(error ? "/login?reason=link" : "/set-password");
  }
  if (tokenHash && type && TYPES.includes(type)) {
    const supabase = await createSupabaseServer();
    const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    if (!error) return go("/set-password");
  }
  return go("/login?reason=link");
}

/** 相対パスでリダイレクト（プロキシ経由でもホスト名が変わらないように） */
function go(path: string) {
  return new NextResponse(null, { status: 303, headers: { Location: path } });
}

/**
 * 管理者が発行したリンク（/auth/open）のボタンから送られる。
 * Chrome はアドレス欄に貼り付けた URL を先読みすることがあり、GET だけだと一度きりのリンクが
 * 本人が開く前に使われてしまう（12/01 本番で発生）。POST は先読みされない。
 */
export async function POST(request: NextRequest) {
  const form = await request.formData();
  const tokenHash = String(form.get("token_hash") ?? "");
  const type = String(form.get("type") ?? "") as EmailOtpType;
  if (tokenHash && (type === "invite" || type === "recovery")) {
    const supabase = await createSupabaseServer();
    const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    if (!error) return go("/set-password");
  }
  return go("/login?reason=link");
}
