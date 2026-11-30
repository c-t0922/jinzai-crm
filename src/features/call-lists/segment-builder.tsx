"use client";
import { useCallback, useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Check, Loader2, ListPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { fmtNum } from "@/lib/format";
import { AGE_GROUPS, EMP_GROUPS, segmentName, type AgeKey, type EmpKey } from "@/lib/call-list-segments";
import { createSegmentList, getSegmentCounts, type PrefCount, type SegmentCount } from "@/server/domain/call-lists/actions";

type CellKey = `${EmpKey}${AgeKey}`;
const key = (emp: EmpKey, age: AgeKey) => `${emp}${age}` as CellKey;

/** 都道府県 → 雇用形態 × 年齢 の人数表から、選んだ区分だけ架電リストにする（P2-CL-01） */
export function SegmentBuilder({ prefs, initial }: { prefs: PrefCount[]; initial: { cells: SegmentCount[]; existing: string[] } | null }) {
  const [pref, setPref] = useState<string | null>(prefs[0]?.pref ?? null);
  const [cells, setCells] = useState<SegmentCount[] | null>(initial?.cells ?? null);
  const [existing, setExisting] = useState<string[]>(initial?.existing ?? []);
  const [error, setError] = useState<string | null>(prefs.length && !initial ? "件数の集計に失敗しました" : null);
  const [selected, setSelected] = useState<Set<CellKey>>(new Set());
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);

  const load = useCallback(async (p: string) => {
    const r = await getSegmentCounts(p);
    if (!r.ok) return void setError(r.error);
    setError(null);
    setCells(r.data.cells);
    setExisting(r.data.existing);
  }, []);
  const choose = (p: string) => {
    setPref(p);
    setSelected(new Set());
    setCells(null);
    setError(null);
    void load(p);
  };

  const count = useMemo(() => {
    const m = new Map<CellKey, SegmentCount>();
    (cells ?? []).forEach((c) => m.set(key(c.emp, c.age), c));
    return m;
  }, [cells]);
  const n = (emp: EmpKey, age: AgeKey) => count.get(key(emp, age))?.n ?? 0;
  const created = (emp: EmpKey, age: AgeKey) => (pref ? existing.includes(segmentName(pref, emp, age)) : false);
  const selectable = (emp: EmpKey, age: AgeKey) => n(emp, age) > 0 && !created(emp, age);

  const toggle = (ks: CellKey[]) =>
    setSelected((s) => {
      const next = new Set(s);
      const allOn = ks.every((k) => next.has(k));
      ks.forEach((k) => (allOn ? next.delete(k) : next.add(k)));
      return next;
    });
  const rowKeys = (emp: EmpKey) => AGE_GROUPS.filter((a) => selectable(emp, a.key)).map((a) => key(emp, a.key));
  const colKeys = (age: AgeKey) => EMP_GROUPS.filter((e) => selectable(e.key, age)).map((e) => key(e.key, age));
  const allKeys = EMP_GROUPS.flatMap((e) => rowKeys(e.key));
  const selectedTotal = [...selected].reduce((a, k) => a + (count.get(k)?.n ?? 0), 0);
  const prefTotal = (cells ?? []).reduce((a, c) => a + c.n, 0);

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
    await load(pref);
  }

  if (!prefs.length) {
    return <Card><CardContent className="py-10 text-center text-sm text-slate-500">リストに入れられる顧客がいません（架電可能・未対応・未割当の顧客が対象です）</CardContent></Card>;
  }

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[240px_1fr]">
      <Card className="lg:max-h-[calc(100vh-180px)] lg:overflow-hidden">
        <CardHeader><CardTitle>① 都道府県</CardTitle></CardHeader>
        <CardContent className="max-h-64 overflow-y-auto lg:max-h-[calc(100vh-240px)]">
          <ul className="grid grid-cols-2 gap-1 sm:grid-cols-4 lg:grid-cols-1" aria-label="都道府県">
            {prefs.map((p) => (
              <li key={p.pref}>
                <button type="button" aria-pressed={pref === p.pref} onClick={() => choose(p.pref)}
                  className={cn("flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-sm",
                    pref === p.pref ? "bg-primary text-white" : "hover:bg-slate-100")}>
                  <span>{p.pref}</span><span className={cn("tabular text-xs", pref === p.pref ? "text-white/80" : "text-slate-500")}>{fmtNum(p.n)}</span>
                </button>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-wrap gap-2">
          <CardTitle>② {pref} の雇用形態 × 年齢</CardTitle>
          <span className="text-xs text-slate-500">マスを押して選びます。行・列の見出しでまとめて選べます。</span>
        </CardHeader>
        <CardContent>
          {error ? (
            <div role="alert" className="flex items-center gap-3 text-sm text-rose-600">{error}<Button size="sm" variant="outline" onClick={() => pref && choose(pref)}>再読み込み</Button></div>
          ) : !cells ? (
            <div className="flex items-center gap-2 py-10 text-sm text-slate-500"><Loader2 className="size-4 animate-spin" /> 件数を集計しています…</div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[640px] table-fixed border-separate border-spacing-1 text-sm">
                  <thead>
                    <tr>
                      <th className="w-28 text-left sm:w-40">
                        <button type="button" className="rounded px-1 text-xs text-accent-blue hover:underline disabled:text-slate-400" disabled={!allKeys.length} onClick={() => toggle(allKeys)}>すべて選択</button>
                      </th>
                      {AGE_GROUPS.map((a) => (
                        <th key={a.key} className="font-medium">
                          <button type="button" className="w-full rounded px-1 py-1 text-xs text-slate-700 hover:bg-slate-100" onClick={() => toggle(colKeys(a.key))}>{a.label}</button>
                        </th>
                      ))}
                      <th className="w-16 text-right text-xs font-medium text-slate-500">計</th>
                    </tr>
                  </thead>
                  <tbody>
                    {EMP_GROUPS.map((e) => (
                      <tr key={e.key}>
                        <th className="text-left font-medium">
                          <button type="button" className="w-full rounded px-1 py-1 text-left text-xs text-slate-700 hover:bg-slate-100" onClick={() => toggle(rowKeys(e.key))}>{e.label}</button>
                        </th>
                        {AGE_GROUPS.map((a) => {
                          const k = key(e.key, a.key);
                          const v = n(e.key, a.key);
                          const done = created(e.key, a.key);
                          const on = selected.has(k);
                          return (
                            <td key={a.key}>
                              <button type="button" aria-pressed={on} disabled={!selectable(e.key, a.key)} onClick={() => toggle([k])}
                                aria-label={`${segmentName(pref!, e.key, a.key)} ${v}件${done ? "（作成済み）" : ""}`}
                                className={cn("flex h-12 w-full flex-col items-center justify-center rounded-md border text-sm tabular",
                                  done ? "border-emerald-200 bg-emerald-50 text-emerald-700" :
                                  on ? "border-accent-blue bg-blue-50 font-semibold text-blue-700" :
                                  v === 0 ? "border-dashed border-slate-200 text-slate-300" : "border-border hover:bg-slate-50",
                                  v > 0 && v < 30 && !done && !on ? "text-slate-400" : "")}>
                                <span>{fmtNum(v)}</span>
                                {done ? <span className="flex items-center gap-0.5 text-[10px]"><Check className="size-3" />作成済み</span> : null}
                              </button>
                            </td>
                          );
                        })}
                        <td className="tabular text-right text-xs text-slate-500">{fmtNum(AGE_GROUPS.reduce((s, a) => s + n(e.key, a.key), 0))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-border pt-4">
                <p className="text-sm text-slate-600">
                  {pref} 計 <span className="tabular font-medium">{fmtNum(prefTotal)}</span> 件 ／ 選択 <span className="tabular font-semibold text-primary">{selected.size}</span> 区分・<span className="tabular font-semibold text-primary">{fmtNum(selectedTotal)}</span> 件
                </p>
                <Button className="ml-auto" disabled={!selected.size || !!progress} onClick={createSelected}>
                  {progress ? <><Loader2 className="animate-spin" /> 作成中 {progress.done}/{progress.total}</> : <><ListPlus /> 選んだ {selected.size} 区分をリストにする</>}
                </Button>
              </div>
              <p className="mt-2 text-xs text-slate-500">
                1 区分 = 1 リスト（例：「{segmentName(pref!, "F", "3")}」）。担当者への割り当ては作成後に各リストの画面で行います。
                灰色の数字は 30 件未満の区分です。<Link href="/call-lists" className="text-accent-blue hover:underline">リスト一覧へ</Link>
              </p>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
