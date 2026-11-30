import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireUser } from "@/server/auth/session";
import { createSupabaseServer } from "@/lib/supabase/server";
import { PageBody, PageHeader } from "@/components/layout/page";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { fmtDateTime, fmtNum, fmtPct, ratio } from "@/lib/format";
import { ListAssign } from "@/features/call-lists/list-assign";
import { ListMembers } from "@/features/call-lists/list-members";
import { parseIncome } from "@/lib/call-list-segments";
import Link from "next/link";
import { ChevronLeft } from "lucide-react";
import { EMPLOYMENT_TYPES } from "@/lib/import/normalize";

export const metadata: Metadata = { title: "架電リスト詳細" };

const FIELD_LABEL: Record<string, string> = {
  first_inquiry_at: "問い合わせ時期", area_pref: "居住エリア", primary_source: "流入元", call_count: "架電回数", last_called_at: "最終架電",
  last_call_result: "過去の架電結果", job_change_intent: "転職意向", queue_state: "対応状況", consent_status: "利用許諾",
  employment: "雇用形態", age: "年齢", income_band: "年収", gender: "性別", debt_band: "借入額", dm_response: "DMの反応",
};
const VALUE_LABEL: Record<string, Record<string, string>> = { employment: { ...EMPLOYMENT_TYPES, unknown: "不明" } };
const OP_SUFFIX: Record<string, string> = { gte: "歳以上", lte: "歳以下", is_null: "不明" };
type Node = { op?: string; rules?: Node[]; field?: string; operator?: string; value?: unknown };
function describe(n: Node): string {
  if (n.rules) return n.rules.map(describe).filter(Boolean).join(n.op === "or" ? " または " : " かつ ");
  const map = VALUE_LABEL[n.field ?? ""] ?? {};
  const v = Array.isArray(n.value) ? (n.value as string[]).map((x) => map[x] ?? x).join("・") : n.operator === "is_null" ? "" : String(n.value ?? "");
  const suffix = n.field === "age" ? OP_SUFFIX[n.operator ?? ""] ?? "" : n.operator === "not_in" ? " 以外" : n.operator === "is_null" ? "不明" : "";
  return `${FIELD_LABEL[n.field ?? ""] ?? n.field}：${v}${suffix}`;
}

export default async function ListDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ after?: string; page?: string; income?: string }> }) {
  await requireUser("calllists.manage");
  const { id } = await params;
  const sp = await searchParams;
  const supabase = await createSupabaseServer();
  const { data: list } = await supabase.from("call_lists").select("*, teams(name)").eq("id", id).maybeSingle();
  if (!list) notFound();
  const [assigns, callers, stats] = await Promise.all([
    supabase.from("assignments").select("user_id, users!assignments_user_id_fkey(name)").eq("call_list_id", id).is("released_at", null),
    supabase.from("user_roles").select("user_id, users!inner(id,name,status)").in("role", ["caller", "team_leader"]),
    supabase.rpc("kpi_dashboard", { p: { listId: id, from: "2000-01-01" } }),
  ]);
  const perUser = new Map<string, { name: string; count: number }>();
  (assigns.data ?? []).forEach((a) => {
    const u = Array.isArray(a.users) ? a.users[0] : a.users;
    const cur = perUser.get(a.user_id) ?? { name: u?.name ?? "—", count: 0 };
    cur.count++;
    perUser.set(a.user_id, cur);
  });
  const users = (callers.data ?? [])
    .map((r) => (Array.isArray(r.users) ? r.users[0] : r.users) as { id: string; name: string; status: string })
    .filter((u, i, a) => u?.status === "active" && a.findIndex((x) => x.id === u.id) === i);
  const cur = stats.data?.current ?? {};
  return (
    <>
      <div className="px-4 pt-4 md:px-6">
        {/* 区分リスト（「東京都｜正社員｜30代」）なら、その都道府県の表へ戻る */}
        <Link href={list.name.split("｜").length === 3 ? `/call-lists?pref=${encodeURIComponent(list.name.split("｜")[0] === "都道府県不明" ? "不明" : list.name.split("｜")[0])}${sp.income ? `&income=${encodeURIComponent(sp.income)}` : ""}` : "/call-lists"}
          className="inline-flex items-center gap-0.5 text-xs text-slate-500 hover:text-accent-blue">
          <ChevronLeft className="size-3.5" /> {list.name.split("｜").length === 3 ? `${list.name.split("｜")[0]} の表に戻る` : "架電リスト管理に戻る"}
        </Link>
      </div>
      <PageHeader title={list.name} description={describe(list.filter_definition) || "条件なし"} />
      <PageBody className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {[
              ["メンバー", fmtNum(list.member_count)],
              ["割当中", fmtNum([...perUser.values()].reduce((s, x) => s + x.count, 0))],
              ["架電数（累計）", fmtNum(cur.calls)],
              ["アポ獲得率（架電）", fmtPct(ratio(cur.appointments, cur.calls))],
            ].map(([k, v]) => (
              <Card key={k}><CardContent><p className="text-xs text-slate-500">{k}</p><p className="tabular mt-1 text-2xl font-semibold">{v}</p></CardContent></Card>
            ))}
          </div>
          <ListMembers listId={list.id} total={list.member_count} after={sp.after} page={Math.max(1, Number(sp.page) || 1)} income={parseIncome(sp.income)} />
          <Card>
            <CardHeader><CardTitle>担当者別の割当状況</CardTitle></CardHeader>
            <CardContent>
              {perUser.size === 0 ? <p className="text-sm text-slate-400">まだ割り当てられていません</p> : (
                <ul className="space-y-1.5">
                  {[...perUser.entries()].sort((a, b) => b[1].count - a[1].count).map(([uid, v]) => (
                    <li key={uid} className="flex items-center gap-3 text-sm">
                      <span className="w-28 truncate">{v.name}</span>
                      <span className="h-2 flex-1 overflow-hidden rounded bg-slate-100"><span className="block h-full bg-accent-blue" style={{ width: `${Math.min(100, (v.count / Math.max(...[...perUser.values()].map((x) => x.count))) * 100)}%` }} /></span>
                      <span className="tabular w-14 text-right">{fmtNum(v.count)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>リスト情報</CardTitle></CardHeader>
            <CardContent className="grid grid-cols-[120px_1fr] gap-y-1.5 text-sm">
              <span className="text-slate-500">種類</span><span>{list.type === "dynamic" ? "動的リスト" : "固定リスト"}</span>
              <span className="text-slate-500">状態</span><span>{list.status === "active" ? <Badge tone="emerald">稼働中</Badge> : <Badge tone="amber">一時停止</Badge>}</span>
              <span className="text-slate-500">チーム</span><span>{list.teams?.name ?? "指定なし"}</span>
              <span className="text-slate-500">優先度</span><span className="tabular">{list.priority}</span>
              <span className="text-slate-500">最終更新</span><span className="tabular">{fmtDateTime(list.refreshed_at)}</span>
            </CardContent>
          </Card>
        </div>
        <ListAssign listId={list.id} status={list.status} type={list.type} users={users.map((u) => ({ id: u.id, name: u.name }))} />
      </PageBody>
    </>
  );
}
