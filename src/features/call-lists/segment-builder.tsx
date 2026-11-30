"use client";
import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ChevronRight, Loader2, ListPlus, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { fmtNum } from "@/lib/format";
import { AGE_GROUPS, EMP_GROUPS, segmentName, type AgeKey, type EmpKey } from "@/lib/call-list-segments";
import { IncomeChips } from "@/features/call-lists/income-chips";
import { createSegmentList, getSegmentCounts, type PrefCount, type SegmentCount, type SegmentList } from "@/server/domain/call-lists/actions";

type CellKey = `${EmpKey}${AgeKey}`;
const key = (emp: EmpKey, age: AgeKey) => `${emp}${age}` as CellKey;
type Detail = { cells: SegmentCount[]; lists: SegmentList[] };

/**
 * 架電リスト管理の区分表（P2-CL-01・02）。
 * 都道府県を選ぶ → 雇用形態 × 年齢 の表。リストがあるマスは押すとそのリストが開き、
 * まだ無いマスは選んで「リストにする」で作成する。
 */
export function SegmentBoard({ prefs, initialPref, initialIncome, initial }: { prefs: PrefCount[]; initialPref: string | null; initialIncome: string[] | null; initial: Detail | null }) {
  const router = useRouter();
  const [pref, setPref] = useState<string | null>(initialPref);
  const [detail, setDetail] = useState<Detail | null>(initial);
  const [error, setError] = useState<string | null>(prefs.length && !initial ? "件数の集計に失敗しました" : null);
  const [selected, setSelected] = useState<Set<CellKey>>(new Set());
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [q, setQ] = useState("");
  const [income, setIncome] = useState<string[] | null>(initialIncome);

  const load = useCallback(async (p: string, inc: string[] | null) => {
    const r = await getSegmentCounts(p, inc);
    if (!r.ok) return void setError(r.error);
    setError(null);
    setDetail(r.data);
  }, []);
  const incQs = (inc: string[] | null) => (inc ? `income=${inc.join(",")}` : "");
  const choose = (p: string, inc: string[] | null = income) => {
    setPref(p);
    setIncome(inc);
    setSelected(new Set());
    setDetail(null);
    setError(null);
    // 戻る・再読み込みで同じ都道府県・年収が開くよう URL に残す
    window.history.replaceState(null, "", `/call-lists?${[`pref=${encodeURIComponent(p)}`, incQs(inc)].filter(Boolean).join("&")}`);
    void load(p, inc);
  };

  const count = useMemo(() => new Map((detail?.cells ?? []).map((c) => [key(c.emp, c.age), c.n])), [detail]);
  const listByName = useMemo(() => new Map((detail?.lists ?? []).map((l) => [l.name, l])), [detail]);
  const n = (emp: EmpKey, age: AgeKey) => count.get(key(emp, age)) ?? 0;
  const listOf = (emp: EmpKey, age: AgeKey) => (pref ? listByName.get(segmentName(pref, emp, age)) : undefined);
  const selectable = (emp: EmpKey, age: AgeKey) => n(emp, age) > 0 && !listOf(emp, age);

  const toggle = (ks: CellKey[]) =>
    setSelected((s) => {
      const next = new Set(s);
      const allOn = ks.length > 0 && ks.every((k) => next.has(k));
      ks.forEach((k) => (allOn ? next.delete(k) : next.add(k)));
      return next;
    });
  const rowKeys = (emp: EmpKey) => AGE_GROUPS.filter((a) => selectable(emp, a.key)).map((a) => key(emp, a.key));
  const colKeys = (age: AgeKey) => EMP_GROUPS.filter((e) => selectable(e.key, age)).map((e) => key(e.key, age));
  const allKeys = EMP_GROUPS.flatMap((e) => rowKeys(e.key));
  const selectedTotal = [...selected].reduce((a, k) => a + (count.get(k) ?? 0), 0);
  const lists = detail?.lists ?? [];
  const listMembers = lists.reduce((a, l) => a + l.members, 0);
  const listAssigned = lists.reduce((a, l) => a + l.assigned, 0);
  const shownPrefs = q.trim() ? prefs.filter((p) => p.pref.includes(q.trim())) : prefs;

  async function createSelected() {
    if (!pref || !selected.size) return;
    const list = [...selected];
    setProgress({ done: 0, total: list.length });
    let made = 0;
    for (const [i, k] of list.entries()) {
      const r = await createSegmentList(pref, { emp: k[0] as EmpKey, age: k[1] as AgeKey });
      if (!r.ok) {
        toast.error(`${i} 件作成した時点で止まりました：${r.error}`);
        break;
      }
      if (!r.data.skipped) made++;
      setProgress({ done: i + 1, total: list.length });
    }
    setProgress(null);
    if (made) toast.success(`${made} 件のリストを作成しました`);
    setSelected(new Set());
    await load(pref, income);
    router.refresh();
  }

  if (!prefs.length) {
    return <Card><CardContent className="py-10 text-center text-sm text-slate-500">リストに入れられる顧客がいません（架電可能・未対応・未割当の顧客が対象です）</CardContent></Card>;
  }

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[260px_1fr]">
      <Card className="lg:sticky lg:top-4 lg:max-h-[calc(100vh-150px)] lg:self-start lg:overflow-hidden">
        <CardHeader className="flex-col items-stretch gap-2">
          <CardTitle>都道府県</CardTitle>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-slate-400" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="絞り込み（例：大阪）" aria-label="都道府県を絞り込む" className="h-8 pl-7 text-sm" />
          </div>
        </CardHeader>
        <CardContent className="max-h-64 overflow-y-auto pt-0 lg:max-h-[calc(100vh-270px)]">
          <ul className="grid grid-cols-2 gap-1 sm:grid-cols-3 lg:grid-cols-1" aria-label="都道府県">
            {shownPrefs.map((p) => {
              const on = pref === p.pref;
              return (
                <li key={p.pref}>
                  <button type="button" aria-pressed={on} onClick={() => choose(p.pref)}
                    className={cn("w-full rounded-md px-2 py-1.5 text-left", on ? "bg-primary text-white" : "hover:bg-slate-100")}>
                    <span className="flex items-center justify-between text-sm"><span className="font-medium">{p.pref}</span><span className={cn("tabular text-xs", on ? "text-white/80" : "text-slate-500")}>{fmtNum(p.n + p.assigned)}人</span></span>
                    <span className={cn("tabular block text-[11px]", on ? "text-white/70" : "text-slate-400")}>
                      {p.lists ? `リスト ${p.lists}・割当 ${fmtNum(p.assigned)}` : "リスト未作成"}
                    </span>
                  </button>
                </li>
              );
            })}
            {!shownPrefs.length ? <li className="py-4 text-center text-xs text-slate-400">該当なし</li> : null}
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-wrap gap-x-4 gap-y-1">
          <CardTitle>{pref} の架電リスト</CardTitle>
          {detail ? (
            <span className="tabular text-xs text-slate-500">リスト {lists.length} 件・{fmtNum(listMembers)} 人・割当中 {fmtNum(listAssigned)} 人</span>
          ) : null}
          <span className="ml-auto flex items-center gap-3 text-[11px] text-slate-500">
            <span className="flex items-center gap-1"><span className="size-3 rounded-sm border border-blue-200 bg-blue-50" />リストあり（押すと開く）</span>
            <span className="flex items-center gap-1"><span className="size-3 rounded-sm border border-dashed border-slate-300 bg-white" />未作成（押して選ぶ）</span>
          </span>
        </CardHeader>
        <div className="border-b border-border px-4 py-2.5">
          <IncomeChips value={income} onToggle={(next) => pref && choose(pref, next)} />
          {income ? <p className="mt-1 text-[11px] text-slate-500">青いマスの人数は、選んだ年収の人だけを数えています。マスを押すと、リストもこの年収で絞り込んで開きます。</p> : null}
        </div>
        <CardContent>
          {error ? (
            <div role="alert" className="flex items-center gap-3 text-sm text-rose-600">{error}<Button size="sm" variant="outline" onClick={() => pref && choose(pref)}>再読み込み</Button></div>
          ) : !detail ? (
            <div className="flex items-center gap-2 py-16 text-sm text-slate-500"><Loader2 className="size-4 animate-spin" /> 読み込んでいます…</div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] table-fixed border-separate border-spacing-1.5 text-sm">
                  <thead>
                    <tr>
                      <th className="w-32 text-left text-xs font-normal text-slate-400 sm:w-40">雇用形態 ＼ 年齢</th>
                      {AGE_GROUPS.map((a) => (
                        <th key={a.key} className="font-medium">
                          <button type="button" className="w-full rounded px-1 py-1 text-xs text-slate-700 hover:bg-slate-100 disabled:cursor-default disabled:hover:bg-transparent" disabled={!colKeys(a.key).length} onClick={() => toggle(colKeys(a.key))} title="未作成のマスをまとめて選ぶ">{a.label}</button>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {EMP_GROUPS.map((e) => (
                      <tr key={e.key}>
                        <th className="text-left font-medium">
                          <button type="button" className="w-full rounded px-1 py-1 text-left text-xs text-slate-700 hover:bg-slate-100 disabled:cursor-default disabled:hover:bg-transparent" disabled={!rowKeys(e.key).length} onClick={() => toggle(rowKeys(e.key))} title="未作成のマスをまとめて選ぶ">{e.label}</button>
                        </th>
                        {AGE_GROUPS.map((a) => {
                          const l = listOf(e.key, a.key);
                          const v = n(e.key, a.key);
                          const k = key(e.key, a.key);
                          const label = segmentName(pref!, e.key, a.key);
                          if (l) {
                            return (
                              <td key={a.key}>
                                <Link href={`/call-lists/${l.id}${income ? `?${incQs(income)}` : ""}`} aria-label={`${label}（${l.members}人）を開く`}
                                  className="group flex h-16 flex-col justify-center rounded-md border border-blue-200 bg-blue-50 px-2 text-blue-900 hover:border-accent-blue hover:bg-blue-100 focus-visible:outline-2 focus-visible:outline-accent-blue">
                                  <span className="flex items-center justify-between"><span className="tabular text-base font-semibold">{fmtNum(l.members)}</span><ChevronRight className="size-3.5 text-blue-400 group-hover:text-accent-blue" /></span>
                                  <span className={cn("tabular text-[11px]", l.assigned ? "text-emerald-700" : "text-slate-500")}>{l.assigned ? `割当 ${fmtNum(l.assigned)}` : "未割当"}{l.status === "paused" ? "・停止中" : ""}</span>
                                </Link>
                              </td>
                            );
                          }
                          const on = selected.has(k);
                          return (
                            <td key={a.key}>
                              <button type="button" aria-pressed={on} disabled={!selectable(e.key, a.key)} onClick={() => toggle([k])}
                                aria-label={`${label} ${v}人（未作成）`}
                                className={cn("flex h-16 w-full flex-col justify-center rounded-md border px-2 text-left",
                                  on ? "border-accent-blue bg-white ring-2 ring-accent-blue/30" :
                                  v === 0 ? "border-dashed border-slate-200 text-slate-300" : "border-dashed border-slate-300 bg-white text-slate-600 hover:border-slate-400")}>
                                <span className="tabular text-base">{v ? fmtNum(v) : "—"}</span>
                                <span className="text-[11px] text-slate-400">{v ? (on ? "選択中" : "未作成") : "該当なし"}</span>
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {selected.size || allKeys.length ? (
                <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-border pt-3">
                  <p className="text-sm text-slate-600">
                    未作成のマス：選択 <span className="tabular font-semibold text-primary">{selected.size}</span> 区分・<span className="tabular font-semibold text-primary">{fmtNum(selectedTotal)}</span> 人
                  </p>
                  <button type="button" className="text-xs text-accent-blue hover:underline" onClick={() => toggle(allKeys)}>未作成をすべて選ぶ／外す</button>
                  <Button className="ml-auto" disabled={!selected.size || !!progress} onClick={createSelected}>
                    {progress ? <><Loader2 className="animate-spin" /> 作成中 {progress.done}/{progress.total}</> : <><ListPlus /> 選んだ {selected.size} 区分をリストにする</>}
                  </Button>
                </div>
              ) : null}
              <p className="mt-2 text-xs text-slate-500">青いマスを押すと、そのリストの画面（担当者への割り当て）が開きます。人数は架電できる人だけを数えています。</p>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
