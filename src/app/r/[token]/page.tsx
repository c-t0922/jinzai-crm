import type { Metadata } from "next";
import { createSupabaseAnon } from "@/lib/supabase/anon";
import { ReplyForm } from "./reply-form";

export const metadata: Metadata = { title: "ご希望の確認", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

type View = { response: string | null; preferredTime: string | null; senderName: string; senderContact: string; senderAddress: string } | null;

/** メール内のボタンの行き先（未ログイン）。開いただけでは何も記録しない（メールの安全確認によるリンク先読み対策） */
export default async function ReplyPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ a?: string }> }) {
  const { token } = await params;
  const { a } = await searchParams;
  const valid = /^[A-Za-z0-9_-]{20,40}$/.test(token);
  const { data } = valid ? await createSupabaseAnon().rpc("dm_reply_view", { p_token: token }) : { data: null };
  const view = data as View;
  return (
    <main className="min-h-dvh bg-surface px-4 py-10">
      <div className="mx-auto w-full max-w-md rounded-xl border border-border bg-white p-6 shadow-card">
        {!view ? (
          <>
            <h1 className="text-lg font-semibold">ページが見つかりません</h1>
            <p className="mt-2 text-sm text-slate-600">リンクが正しくないか、期限が切れています。お手数ですが、メールに記載の問い合わせ先までご連絡ください。</p>
          </>
        ) : (
          <>
            <p className="text-xs text-slate-500">{view.senderName}</p>
            <ReplyForm token={token} initialMode={a === "stop" ? "stop" : "reply"} current={view.response} />
            <hr className="my-6 border-border" />
            <p className="text-xs leading-relaxed text-slate-500">
              送信者：{view.senderName}<br />住所：{view.senderAddress}<br />お問い合わせ：{view.senderContact}
            </p>
          </>
        )}
      </div>
    </main>
  );
}
