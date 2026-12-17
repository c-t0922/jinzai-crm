import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { supabaseAnonKey, supabaseUrl } from "@/lib/supabase/env";

/** セッションの更新と未ログイン時のリダイレクト（楽観的チェック。本チェックは各ページ・API・RLS） */
export async function proxy(request: NextRequest) {
  // お客様向けの専用ページ（/r/）はログインと無関係。Supabase への問い合わせをせずにすぐ返す（表示を速くする）
  if (request.nextUrl.pathname.startsWith("/r/")) {
    const headers = new Headers(request.headers);
    headers.set("x-lp", "1");
    const res = NextResponse.next({ request: { headers } });
    res.headers.set("X-Frame-Options", "DENY");
    res.headers.set("Referrer-Policy", "same-origin");
    return res;
  }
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
  const isPublic = path.startsWith("/login") || path.startsWith("/auth/") || path.startsWith("/api/webhooks") || path.startsWith("/api/jobs/") || path.startsWith("/r/");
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
  matcher: ["/((?!_next/|lp/|favicon.ico|.*\\.(?:svg|png|jpg|ico|woff2)$).*)"],
};
