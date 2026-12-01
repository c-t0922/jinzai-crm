/** 専用ページの読み込み中（サーバーの応答を待つ間もすぐに表示する） */
export default function Loading() {
  return (
    <main className="min-h-dvh bg-lp-ivory" aria-busy="true">
      <div className="bg-lp-ink px-6 pb-14 pt-12 text-center">
        <div className="mx-auto size-14 animate-pulse rounded-full border border-lp-gold-line" />
        <p className="mt-6 font-mincho text-sm tracking-[0.2em] text-white/75">特別なご招待</p>
        <div className="mx-auto mt-4 h-9 w-44 animate-pulse rounded bg-white/10" />
      </div>
      <div className="mx-auto -mt-6 w-full max-w-md px-4">
        <div className="h-64 animate-pulse rounded-2xl bg-white shadow-card" />
      </div>
      <p className="sr-only" role="status">読み込んでいます</p>
    </main>
  );
}
