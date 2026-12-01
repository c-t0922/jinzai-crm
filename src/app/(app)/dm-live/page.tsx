import type { Metadata } from "next";
import { requireUser } from "@/server/auth/session";
import { createSupabaseServer } from "@/lib/supabase/server";
import { PageBody, PageHeader } from "@/components/layout/page";
import { ErrorState } from "@/components/states";
import { DmLive, type LiveRow } from "@/features/dm/dm-live";

export const metadata: Metadata = { title: "DMの反応（リアルタイム）" };
export const dynamic = "force-dynamic";

/** DM の専用ページを開いた・予約した人を新しい順に表示し、10 秒ごとに更新する（P2-DM-10） */
export default async function DmLivePage({ searchParams }: { searchParams: Promise<{ h?: string }> }) {
  const me = await requireUser("callcenter.use");
  const { h } = await searchParams;
  const hours = h === "24" ? 24 : h === "168" ? 168 : 72;
  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.rpc("dm_live", { p_hours: hours });
  const manager = me.roles.some((r) => r === "admin" || r === "pm");
  return (
    <>
      <PageHeader
        title="DMの反応（リアルタイム）"
        description={manager ? "専用ページを開いた人・予約した人が、開いた瞬間にここに並びます（全員分）" : "あなたの担当で、専用ページを開いた人・予約した人が、開いた瞬間にここに並びます"}
      />
      <PageBody>
        {error ? <ErrorState title="読み込めませんでした" description="時間をおいて再読み込みしてください" /> : <DmLive rows={(data ?? []) as LiveRow[]} hours={hours} at={new Date().toISOString()} />}
      </PageBody>
    </>
  );
}
