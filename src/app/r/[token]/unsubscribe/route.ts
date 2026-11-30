import { NextResponse, type NextRequest } from "next/server";
import { createSupabaseAnon } from "@/lib/supabase/anon";

/** RFC 8058 ワンクリック配信停止（メールソフトの「配信停止」ボタンから POST される） */
export async function POST(_req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[A-Za-z0-9_-]{20,40}$/.test(token)) return new NextResponse(null, { status: 404 });
  const { data } = await createSupabaseAnon().rpc("dm_reply_submit", { p_token: token, p_response: "opt_out", p_preferred: null, p_source: "one_click" });
  return new NextResponse(null, { status: data === true ? 200 : 404 });
}

/** ブラウザで開かれた場合は確認画面へ（GET では記録しない。リンク先読みでの誤登録を防ぐ） */
export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const url = req.nextUrl.clone();
  url.pathname = `/r/${encodeURIComponent(token)}`;
  url.search = "?a=stop";
  return NextResponse.redirect(url);
}
