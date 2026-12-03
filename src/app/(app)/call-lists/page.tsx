import type { Metadata } from "next";
import Link from "next/link";
import { SlidersHorizontal } from "lucide-react";
import { requireUser } from "@/server/auth/session";
import { createSupabaseServer } from "@/lib/supabase/server";
import { PageBody, PageHeader } from "@/components/layout/page";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { fmtDateTime, fmtNum } from "@/lib/format";
import { SegmentBoard } from "@/features/call-lists/segment-builder";
import { parseIncome } from "@/lib/call-list-segments";
import { getPrefCounts, getSegmentCounts } from "@/server/domain/call-lists/actions";

export const metadata: Metadata = { title: "架電リスト管理" };

/** 架電リスト管理：都道府県 → 雇用形態 × 年齢 の表で見る（P2-CL-02）。区分以外の条件で作ったリストは下に一覧 */
export default async function CallListsPage({ searchParams }: { searchParams: Promise<{ pref?: string; income?: string }> }) {
  await requireUser("calllists.manage");
  const { pref: qp, income: qi } = await searchParams;
  const income = parseIncome(qi);
  const supabase = await createSupabaseServer();
  // URL で都道府県が決まっているときは、区分の人数も同時に取りにいく（往復を 1 回分減らす）
  const [prefs, others, early] = await Promise.all([
    getPrefCounts(),
    supabase.from("call_lists").select("id,name,type,status,member_count,refreshed_at,updated_at").neq("status", "archived").not("name", "like", "%｜%｜%").order("created_at", { ascending: false }).limit(100),
    qp ? getSegmentCounts(qp, income) : null,
  ]);
  const list = prefs.ok ? prefs.data : [];
  const pref = list.find((p) => p.pref === qp)?.pref ?? list[0]?.pref ?? null;
  const first = !pref ? null : pref === qp && early?.ok ? early : await getSegmentCounts(pref, income);
  return (
    <>
      <PageHeader
        title="架電リスト管理"
        description="都道府県を選び、雇用形態 × 年齢 のマスを押すとリストが開きます"
        actions={<Link href="/call-lists/new" className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-white px-3.5 text-sm font-medium text-slate-700 hover:bg-slate-50"><SlidersHorizontal className="size-4" /> 条件を指定して作成</Link>}
      />
      <PageBody className="space-y-4">
        {prefs.ok ? (
          <SegmentBoard key={pref ?? ""} prefs={list} initialPref={pref} initialIncome={income} initial={first?.ok ? first.data : null} />
        ) : (
          <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">{prefs.error}</p>
        )}
        {others.data?.length ? (
          <section className="rounded-xl border border-border bg-white shadow-card">
            <h2 className="border-b border-border px-4 py-3 text-sm font-semibold">条件を指定して作ったリスト</h2>
            <Table>
              <THead><tr><TH>リスト名</TH><TH>種類</TH><TH className="text-right">人数</TH><TH>状態</TH><TH>更新</TH></tr></THead>
              <TBody>
                {others.data.map((l) => (
                  <TR key={l.id}>
                    <TD><Link href={`/call-lists/${l.id}`} className="font-medium hover:text-accent-blue">{l.name}</Link></TD>
                    <TD>{l.type === "dynamic" ? <Badge tone="blue">動的</Badge> : <Badge>固定</Badge>}</TD>
                    <TD className="tabular text-right">{fmtNum(l.member_count)}</TD>
                    <TD>{l.status === "active" ? <Badge tone="emerald">稼働中</Badge> : <Badge tone="amber">一時停止</Badge>}</TD>
                    <TD className="tabular text-xs">{fmtDateTime(l.refreshed_at ?? l.updated_at)}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </section>
        ) : null}
      </PageBody>
    </>
  );
}
