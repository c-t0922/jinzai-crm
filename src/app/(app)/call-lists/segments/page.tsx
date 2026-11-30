import type { Metadata } from "next";
import { requireUser } from "@/server/auth/session";
import { PageBody, PageHeader } from "@/components/layout/page";
import { SegmentBuilder } from "@/features/call-lists/segment-builder";
import { getPrefCounts, getSegmentCounts } from "@/server/domain/call-lists/actions";

export const metadata: Metadata = { title: "区分ごとに架電リストを作成" };

export default async function SegmentListsPage() {
  await requireUser("calllists.manage");
  const r = await getPrefCounts();
  // 最初は人数の多い都道府県を開く
  const first = r.ok && r.data[0] ? await getSegmentCounts(r.data[0].pref) : null;
  return (
    <>
      <PageHeader title="区分ごとに架電リストを作成" description="都道府県 → 雇用形態 → 年齢 で分けます。人数は架電可能・未対応・未割当の顧客です" />
      <PageBody>
        {r.ok ? <SegmentBuilder prefs={r.data} initial={first?.ok ? first.data : null} /> : <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">{r.error}</p>}
      </PageBody>
    </>
  );
}
