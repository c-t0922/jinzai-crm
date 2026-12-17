import type { Metadata } from "next";
import { requireUser } from "@/server/auth/session";
import { createSupabaseServer } from "@/lib/supabase/server";
import { can } from "@/lib/permissions";
import { PageBody, PageHeader } from "@/components/layout/page";
import { ErrorState } from "@/components/states";
import { TodayBoard, type ScoutToday } from "@/features/scout/today-board";
import { SCOUT_VIEWS, type ScoutView } from "@/lib/scout";

export const metadata: Metadata = { title: "本日の架電" };
export const dynamic = "force-dynamic";

/**
 * 本日の架電（P1-SCOUT-05、指示書 7・11・16 章）。朝 7〜9 時に SMS を送れた人が送信と同時に並び、
 * LP アクセス・返信で優先ランク（S/A/B/C）が自動で上がる。LP を見ていない人も全員が架電対象。
 */
export default async function TodayPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const me = await requireUser("callcenter.use");
  const sp = await searchParams;
  const view = (SCOUT_VIEWS.find((v) => v.key === sp.view)?.key ?? "today") as ScoutView;
  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.rpc("scout_today", { p_view: view, p_date: null });
  const d = data as ScoutToday | null;
  const date = d?.date ? new Date(`${d.date}T00:00:00+09:00`).toLocaleDateString("ja-JP", { timeZone: "Asia/Tokyo", month: "long", day: "numeric", weekday: "short" }) : "";
  return (
    <>
      <PageHeader title="本日の架電" description={`${date}　朝のSMSを送った人が送信と同時に並びます。LPを見た人・返信した人ほど上に来ます（全員が架電対象）`} />
      <PageBody>
        {error || !d ? <ErrorState title="読み込めませんでした" description="時間をおいて再読み込みしてください" /> : <TodayBoard initial={d} view={view} canManage={can(me.roles, "scout.view")} />}
      </PageBody>
    </>
  );
}
