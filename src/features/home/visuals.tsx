import { ArrowDownRight, ArrowRight, ArrowUpRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { deltaOf } from "@/lib/pace";

/** 目標達成率のリング（SVG・サーバー描画）。100% 到達時は控えめに光らせる */
export function GoalRing({ pct, size = 96, stroke = 9, label, children }: { pct: number | null; size?: number; stroke?: number; label: string; children?: React.ReactNode }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const p = pct === null ? 0 : Math.min(Math.max(pct, 0), 1);
  const done = pct !== null && pct >= 1;
  return (
    <div className={cn("relative shrink-0 rounded-full", done && "animate-glow")} style={{ width: size, height: size }} role="img" aria-label={label}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--surface-2)" strokeWidth={stroke} />
        {pct !== null ? (
          <circle
            cx={size / 2} cy={size / 2} r={r} fill="none"
            stroke={done ? "var(--success)" : "var(--accent-blue)"} strokeWidth={stroke} strokeLinecap="round"
            strokeDasharray={c} strokeDashoffset={c * (1 - p)}
            style={{ transition: "stroke-dashoffset 600ms ease-out" }}
          />
        ) : null}
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">{children}</div>
    </div>
  );
}

/** 比較の差分表示。比較対象・現在とも 0 なら「—」 */
export function Delta({ current, base, label, className }: { current: number; base: number; label: string; className?: string }) {
  const { diff, rate } = deltaOf(current, base);
  if (current === 0 && base === 0) return <span className={cn("text-slate-400", className)}>{label} —</span>;
  const Icon = diff > 0 ? ArrowUpRight : diff < 0 ? ArrowDownRight : ArrowRight;
  return (
    <span className={cn("inline-flex items-center gap-0.5 whitespace-nowrap", diff > 0 ? "text-emerald-700" : diff < 0 ? "text-rose-700" : "text-slate-500", className)}>
      <Icon className="size-3.5 shrink-0" aria-hidden />
      <span className="text-slate-500">{label}</span>
      <span className="tabular font-medium">{diff > 0 ? "+" : ""}{diff.toLocaleString("ja-JP")}</span>
      {rate !== null ? <span className="tabular hidden text-[11px] opacity-80 sm:inline">（{rate > 0 ? "+" : ""}{Math.round(rate * 100)}%）</span> : null}
    </span>
  );
}

/** 直近の推移（小さな棒）。最後の棒＝今日を強調。値が全て 0 でも枠は表示する */
export function MiniBars({ data, label, unit = "件", height = 56, tone = "blue" }: { data: { day: string; value: number }[]; label: string; unit?: string; height?: number; tone?: "blue" | "emerald" }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  const fill = tone === "emerald" ? "var(--success)" : "var(--accent-blue)";
  return (
    <figure aria-label={label} className="w-full">
      <div className="flex items-end gap-[3px]" style={{ height }}>
        {data.map((d, i) => {
          const last = i === data.length - 1;
          const dow = new Date(`${d.day}T00:00:00+09:00`).getUTCDay();
          return (
            <div key={d.day} className="group relative flex h-full flex-1 items-end" title={`${Number(d.day.slice(5, 7))}/${Number(d.day.slice(8, 10))}：${d.value.toLocaleString("ja-JP")}${unit}`}>
              <div
                className="w-full rounded-t-[3px]"
                style={{ height: `${Math.max((d.value / max) * 100, d.value ? 4 : 1.5)}%`, background: d.value ? fill : "var(--border)", opacity: last ? 1 : dow === 0 || dow === 6 ? 0.35 : 0.55 }}
              />
            </div>
          );
        })}
      </div>
      <figcaption className="mt-1 flex justify-between text-[10px] text-slate-400">
        <span>{Number(data[0]?.day.slice(5, 7))}/{Number(data[0]?.day.slice(8, 10))}</span>
        <span>今日</span>
      </figcaption>
    </figure>
  );
}

/** 横棒の進捗（担当者の月間目標など） */
export function ProgressBar({ value, max, className, label }: { value: number; max: number | null; className?: string; label: string }) {
  if (!max) return <span className="text-[11px] text-slate-400">目標未設定</span>;
  const p = Math.min(value / max, 1);
  return (
    <div className={cn("h-1.5 w-full overflow-hidden rounded-full bg-surface-2", className)} role="progressbar" aria-label={label} aria-valuenow={Math.round(p * 100)} aria-valuemin={0} aria-valuemax={100}>
      <div className={cn("h-full rounded-full", p >= 1 ? "bg-success" : "bg-accent-blue")} style={{ width: `${p * 100}%` }} />
    </div>
  );
}
