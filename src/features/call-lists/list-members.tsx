import Link from "next/link";
import { ChevronRight, ChevronsLeft } from "lucide-react";
import { createSupabaseServer } from "@/lib/supabase/server";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { QueueBadge, RESULT_LABEL } from "@/components/status";
import { fmtDate, fmtDateTime, fmtNum } from "@/lib/format";
import { EMPLOYMENT_TYPES } from "@/lib/import/normalize";

type Row = {
  id: string; full_name: string; kana: string; area_city: string | null; birth_year: number | null; employment_type: string | null;
  queue_state: string; call_count: number; last_called_at: string | null; last_call_result: string | null; callable: boolean; assignee: string | null;
  first_inquiry_at: string | null; name_bad: boolean; k1: number; k2: number;
};

/** リストの中のお客様（問い合わせが新しい順、名前不備は最後。1 ページ 50 件・キーセット方式）。P2-CL-03・04 */
export async function ListMembers({ listId, total, after, page }: { listId: string; total: number; after?: string; page: number }) {
  const supabase = await createSupabaseServer();
  let cur: { b: number; t: number; id: string } | null = null;
  try {
    cur = after ? (JSON.parse(Buffer.from(after, "base64url").toString("utf8")) as { b: number; t: number; id: string }) : null;
  } catch {
    cur = null;
  }
  const { data, error } = await supabase.rpc("cl_members", { p_list: listId, p_after: cur, p_limit: 50 });
  const rows = (data?.rows ?? []) as Row[];
  const last = rows.at(-1);
  const next = data?.hasMore && last ? Buffer.from(JSON.stringify({ b: last.k1, t: last.k2, id: last.id })).toString("base64url") : null;
  const year = new Date().getFullYear();
  const from = (page - 1) * 50 + 1;
  const btn = "inline-flex h-8 items-center gap-1 rounded-md border border-border bg-white px-2.5 text-xs font-medium text-slate-700 hover:bg-slate-50";
  return (
    <Card id="members">
      <CardHeader className="flex-wrap gap-2">
        <CardTitle>お客様一覧</CardTitle>
        <span className="tabular text-xs text-slate-500">{rows.length ? `${fmtNum(from)}〜${fmtNum(from + rows.length - 1)} 件目 ／ 全 ${fmtNum(total)} 件（問い合わせが新しい順・名前不備は最後）` : `全 ${fmtNum(total)} 件`}</span>
        <span className="ml-auto flex gap-1.5">
          {page > 1 ? <Link className={btn} href={`?#members`} aria-label="最初のページへ"><ChevronsLeft className="size-3.5" />最初へ</Link> : null}
          {next ? <Link className={btn} href={`?after=${next}&page=${page + 1}#members`}>次の 50 件<ChevronRight className="size-3.5" /></Link> : null}
        </span>
      </CardHeader>
      <CardContent className="p-0">
        {error ? (
          <p role="alert" className="p-4 text-sm text-rose-600">お客様一覧を読み込めませんでした。再読み込みしてください。</p>
        ) : !rows.length ? (
          <p className="p-6 text-center text-sm text-slate-400">このリストにはまだお客様がいません</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <THead>
                <tr><TH>お名前</TH><TH>問い合わせ</TH><TH>年齢</TH><TH>雇用形態</TH><TH>市区町村</TH><TH>状況</TH><TH className="text-right">架電</TH><TH>最終架電</TH><TH>担当</TH></tr>
              </THead>
              <TBody>
                {rows.map((r) => (
                  <TR key={r.id}>
                    <TD>
                      <Link href={`/contacts/${r.id}`} className="font-medium hover:text-accent-blue">{r.full_name.trim() || "（未入力）"}</Link>
                      {r.name_bad ? <span className="ml-1.5 rounded bg-amber-50 px-1 py-0.5 text-[10px] font-medium text-amber-700 ring-1 ring-amber-200" title="記号だけ・1 文字だけのお名前です（LP の入力そのまま）">名前不備</span> : null}
                      {r.kana ? <span className="block text-[11px] text-slate-400">{r.kana}</span> : null}
                    </TD>
                    <TD className="tabular text-xs">{fmtDate(r.first_inquiry_at)}</TD>
                    <TD className="tabular text-xs">{r.birth_year ? `${Math.floor((year - r.birth_year) / 10) * 10}代` : "—"}</TD>
                    <TD className="text-xs">{r.employment_type ? (EMPLOYMENT_TYPES as Record<string, string>)[r.employment_type] ?? r.employment_type : "—"}</TD>
                    <TD className="text-xs">{r.area_city ?? "—"}</TD>
                    <TD><QueueBadge state={r.queue_state} />{!r.callable ? <span className="ml-1 text-[11px] text-rose-600">架電不可</span> : null}</TD>
                    <TD className="tabular text-right text-xs">{r.call_count}</TD>
                    <TD className="tabular text-xs">{r.last_called_at ? <>{fmtDateTime(r.last_called_at)}<span className="block text-[11px] text-slate-400">{RESULT_LABEL[r.last_call_result ?? ""] ?? ""}</span></> : "—"}</TD>
                    <TD className="text-xs">{r.assignee ?? <span className="text-slate-400">未割当</span>}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
