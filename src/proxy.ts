import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { supabaseAnonKey, supabaseUrl } from "@/lib/supabase/env";

/** セッションの更新と未ログイン時のリダイレクト（楽観的チェック。本チェックは各ページ・API・RLS） */
export async function proxy(request: NextRequest) {
  // 引っ越し後の旧 URL（Cloudflare workers.dev）：すべてのページを新しい URL の同じパスへ転送する。
  // 配信済みの DM のリンク（/r/…）も切れない。新サーバーでは REDIRECT_TO_ORIGIN を設定しない。
  const moveTo = process.env.REDIRECT_TO_ORIGIN;
  if (moveTo && /^https:\/\/[a-z0-9.-]+$/i.test(moveTo)) {
    const { pathname, search } = request.nextUrl;
    return NextResponse.redirect(`${moveTo}${pathname}${search}`, 308);
  }
  // 死活監視用（ログイン不要。DB への疎通も確認する）
  if (request.nextUrl.pathname === "/api/health") return NextResponse.next();
  let response = NextResponse.next({ request });
  const supabase = createServerClient(supabaseUrl(), supabaseAnonKey(), {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        list.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        list.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
      },
    },
  });
  // getClaims：期限切れならトークンを更新し、署名はローカルで検証する（Auth サーバーへの往復を省く）
  const { data } = await supabase.auth.getClaims();
  const path = request.nextUrl.pathname;
  const isPublic = path.startsWith("/login") || path.startsWith("/auth/") || path.startsWith("/api/webhooks") || path.startsWith("/r/");
  if (!data?.claims && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = path === "/" ? "" : `?next=${encodeURIComponent(path)}`;
    return NextResponse.redirect(url);
  }
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Referrer-Policy", "same-origin");
  return response;
}

export const config = {
  matcher: ["/((?!_next/|favicon.ico|.*\\.(?:svg|png|jpg|ico)$).*)"],
};
