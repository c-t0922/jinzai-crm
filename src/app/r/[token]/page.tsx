import type { Metadata } from "next";
import { createSupabaseAnon } from "@/lib/supabase/anon";
import { ScoutPage, type Day } from "./reply-form";

export const metadata: Metadata = { title: "特別なご案内", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

type View = {
  test?: boolean; response: string | null; preferredTime: string | null; lastName: string | null; bookedSlot: string | null; careerTiming: string | null; meetUrl?: string | null;
  expiresAt: string | null; expired: boolean; slots: Day[];
  senderName: string; senderContact: string; senderAddress: string;
} | null;

/**
 * DM（SMS・メール）のリンク先＝お一人ずつの専用ページ（未ログイン）。宛名は姓だけを表示する。
 * 開封はページが画面で表示されたとき（JavaScript）に記録し、リンクの先読みでは記録しない。
 */
export default async function ReplyPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ a?: string }> }) {
  const { token } = await params;
  const { a } = await searchParams;
  const valid = /^[A-Za-z0-9_-]{20,40}$/.test(token);
  const { data } = valid ? await createSupabaseAnon().rpc("dm_reply_view", { p_token: token }) : { data: null };
  const view = data as View;
  if (!view) {
    return (
      <main className="min-h-dvh bg-surface px-4 py-10">
        <div className="mx-auto w-full max-w-md rounded-xl border border-border bg-white p-6 shadow-card">
          <h1 className="text-lg font-semibold">ページが見つかりません</h1>
          <p className="mt-2 text-sm text-slate-600">リンクが正しくないか、期限が切れています。お手数ですが、メッセージに記載の問い合わせ先までご連絡ください。</p>
        </div>
      </main>
    );
  }
  return <ScoutPage token={token} initialMode={a === "stop" ? "stop" : "reply"} view={view} />;
}
