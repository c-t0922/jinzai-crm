import type { Metadata } from "next";
import { createSupabaseAnon } from "@/lib/supabase/anon";
import { DM_MEETING_MINUTES, freeSlots } from "@/lib/dm-booking";
import { getStaffBusy } from "@/server/domain/dm/staff-busy";
import { MobileLp, type Day, type LpView } from "./lp-mobile";

/**
 * 予約枠から、担当者（西島さん）の Google カレンダーで埋まっている時間を除く（P2-DM-15）。
 * Google への問い合わせを待たずにページを先に出し、枠の部分だけ後から表示する（Suspense）。
 */
async function availableSlots(days: Day[]): Promise<Day[]> {
  const all = days.flatMap((d) => d.slots.map((s) => s.at)).sort();
  if (all.length === 0) return days;
  const end = new Date(Date.parse(all[all.length - 1]) + DM_MEETING_MINUTES * 60_000).toISOString();
  const r = await getStaffBusy(all[0], end);
  return r.ok ? freeSlots(days, r.busy) : days;
}

export const metadata: Metadata = { title: { absolute: "無料キャリア面談のご案内" }, robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

/**
 * DM（SMS・メール）のリンク先＝お一人ずつの専用ページ（未ログイン・スマホ専用、P2-DM-16）。宛名は姓だけを表示する。
 * デザインは配信で選んだもの（1=特別オファー型、2=問いかけ型、3=西島のイラスト入り）。?v=1〜3 で見比べられる（見た目だけ）。
 * 開封はページが画面で表示されたとき（JavaScript）に記録し、リンクの先読みでは記録しない。
 */
export default async function ReplyPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ a?: string; v?: string }> }) {
  const { token } = await params;
  const { a, v } = await searchParams;
  const valid = /^[A-Za-z0-9_-]{10,40}$/.test(token);
  const { data } = valid ? await createSupabaseAnon().rpc("dm_reply_view", { p_token: token }) : { data: null };
  const view = data as (LpView & { slots: Day[] }) | null;
  if (!view) {
    return (
      <main className="min-h-dvh bg-white px-5 py-12">
        <div className="mx-auto w-full max-w-md">
          <h1 className="text-lg font-bold">ページが見つかりません</h1>
          <p className="mt-2 text-sm text-slate-600">リンクが正しくないか、期限が切れています。お手数ですが、メッセージに記載の問い合わせ先までご連絡ください。</p>
        </div>
      </main>
    );
  }
  const variant = v === "1" || v === "2" || v === "3" ? (Number(v) as 1 | 2 | 3) : view.variant === 2 || view.variant === 3 ? view.variant : 1;
  const slots = view.expired ? Promise.resolve(view.slots) : availableSlots(view.slots);
  return <MobileLp variant={variant} token={token} initialMode={a === "stop" ? "stop" : "reply"} view={view} slots={slots} />;
}
