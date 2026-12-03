/** 専用ページの読み込み中（サーバーの応答を待つ間もすぐに表示する） */
export default function Loading() {
  return (
    <main className="min-h-dvh bg-white px-5 pt-10" aria-busy="true">
      <div className="mx-auto max-w-[480px] space-y-4">
        <div className="h-6 w-48 animate-pulse rounded-full bg-slate-100" />
        <div className="h-24 animate-pulse rounded-lg bg-slate-100" />
        <div className="grid grid-cols-2 gap-2"><div className="h-16 animate-pulse rounded-xl bg-slate-100" /><div className="h-16 animate-pulse rounded-xl bg-slate-100" /></div>
      </div>
      <p className="sr-only" role="status">読み込んでいます</p>
    </main>
  );
}
