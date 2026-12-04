"use client";
import Link from "next/link";
import { cn } from "@/lib/utils";
import type { SmsTemplate } from "@/lib/sms-templates";

/**
 * 登録した SMS の定型文を選んで入れる（P2-DM-19）。DM 配信の作成と「SMS のやり取り」の返信欄で使う。
 * 押すと本文がその定型文に置き換わる（入れたあとに直してから送れる）。
 */
export function SmsTemplatePicker({ templates, selectedId, onPick, manageHref, className }: {
  templates: SmsTemplate[]; selectedId?: string | null; onPick: (t: SmsTemplate) => void; manageHref?: string; className?: string;
}) {
  if (!templates.length) {
    return manageHref ? (
      <p className={cn("text-xs text-slate-500", className)}>
        定型文はまだありません。<Link href={manageHref} className="text-accent-blue underline underline-offset-2">DM配信の画面</Link>で登録できます。
      </p>
    ) : null;
  }
  return (
    <div className={cn("flex flex-wrap items-center gap-1.5", className)} role="group" aria-label="定型文" data-testid="sms-templates">
      <span className="text-xs text-slate-500">定型文</span>
      {templates.map((t) => (
        <button key={t.id} type="button" onClick={() => onPick(t)} title={t.body} aria-pressed={selectedId === t.id}
          className={cn("max-w-full truncate rounded-full border px-3 py-1 text-xs focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
            selectedId === t.id ? "border-accent-blue bg-blue-50 text-accent-blue" : "border-border bg-white text-slate-600 hover:bg-slate-50")}>
          {t.label}
        </button>
      ))}
      {manageHref ? <Link href={manageHref} className="text-xs text-slate-500 underline underline-offset-2 hover:text-slate-700">編集</Link> : null}
    </div>
  );
}
