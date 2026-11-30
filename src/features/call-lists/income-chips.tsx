import Link from "next/link";
import { cn } from "@/lib/utils";
import { fmtNum } from "@/lib/format";
import { INCOME_OPTIONS, toggleIncome } from "@/lib/call-list-segments";

const chip = (on: boolean) =>
  cn("inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs", on ? "border-accent-blue bg-blue-50 font-medium text-blue-700" : "border-border bg-white text-slate-600 hover:bg-slate-50");

/** 年収ボタン（押すと絞り込み・もう一度押すと解除。複数選べる）。P2-CL-05 */
export function IncomeChips({ value, counts, onToggle, hrefFor }: {
  value: string[] | null;
  counts?: Record<string, number> | null;
  onToggle?: (next: string[] | null) => void;
  hrefFor?: (next: string[] | null) => string;
}) {
  const item = (key: string | null, label: string) => {
    const on = key === null ? !value : !!value?.includes(key);
    const next = toggleIncome(value, key);
    const n = counts ? (key === null ? Object.values(counts).reduce((a, x) => a + x, 0) : counts[key] ?? 0) : null;
    const body = <>{label}{n !== null ? <span className="tabular text-[10px] opacity-70">{fmtNum(n)}</span> : null}</>;
    return hrefFor ? (
      <Link key={key ?? "all"} href={hrefFor(next)} scroll={false} aria-pressed={on} className={chip(on)}>{body}</Link>
    ) : (
      <button key={key ?? "all"} type="button" aria-pressed={on} onClick={() => onToggle?.(next)} className={chip(on)}>{body}</button>
    );
  };
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="年収で絞り込む">
      <span className="mr-0.5 text-xs font-medium text-slate-600">年収</span>
      {item(null, "すべて")}
      {INCOME_OPTIONS.map(([k, l]) => item(k, l))}
    </div>
  );
}
