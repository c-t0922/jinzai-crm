import type { Metadata } from "next";
import { KeyRound } from "lucide-react";
import { getBrand } from "@/server/settings/app-settings";

export const metadata: Metadata = { title: "パスワードの設定", robots: { index: false } };

/**
 * 管理者が発行した招待・パスワード設定リンクの入口。ボタンを押したときだけリンクを使う
 * （ブラウザや LINE の先読みで、一度きりのリンクが使われてしまうのを防ぐ）。
 */
export default async function AuthOpenPage({ searchParams }: { searchParams: Promise<{ th?: string; type?: string }> }) {
  const { th, type } = await searchParams;
  const ok = !!th && /^[A-Za-z0-9_-]{10,200}$/.test(th) && (type === "invite" || type === "recovery");
  return (
    <main className="flex min-h-dvh items-center justify-center bg-surface px-4">
      <div className="w-full max-w-sm rounded-lg border border-border bg-white p-6 text-sm shadow-sm">
        <h1 className="mb-2 text-lg font-semibold text-slate-900">{(await getBrand()).name} のパスワード設定</h1>
        {ok ? (
          <form method="post" action="/auth/confirm" className="space-y-4">
            <p className="text-slate-600">下のボタンを押すと、パスワードの設定画面に進みます。このリンクは一度だけ使えます。</p>
            <input type="hidden" name="token_hash" value={th} />
            <input type="hidden" name="type" value={type} />
            <button type="submit" data-testid="auth-open" className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-md bg-primary font-medium text-white hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              <KeyRound className="size-4" aria-hidden /> パスワードを設定する
            </button>
          </form>
        ) : (
          <p className="text-rose-700">リンクが正しくありません。管理者にリンクの再発行を依頼してください。</p>
        )}
      </div>
    </main>
  );
}
