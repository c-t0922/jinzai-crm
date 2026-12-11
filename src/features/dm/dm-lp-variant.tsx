"use client";
import { useState, useTransition } from "react";
import { ExternalLink, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { setCampaignLpVariant } from "@/server/domain/dm/actions";

const OPTIONS = [
  { v: 1 as const, title: "LP① 特別オファー型", desc: "白×深緑。特別感・信頼感" },
  { v: 2 as const, title: "LP② 問いかけ型", desc: "黒×ライム。強い問いかけ" },
  { v: 3 as const, title: "LP③ 西島のイラスト入り", desc: "白×青。面談担当・西島の紹介（追いかけSMSの初期値）" },
];

/** 配信の専用ページ（LP）のデザインを選ぶ。送信後に変えても、次に開いた人から新しいデザインになる（P2-DM-16） */
export function DmLpVariant({ id, variant }: { id: string; variant: 1 | 2 | 3 }) {
  const [value, setValue] = useState(variant);
  const [pending, start] = useTransition();
  return (
    <div className="space-y-2">
      <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label="専用ページのデザイン">
        {OPTIONS.map((o) => (
          <div key={o.v} className={cn("flex items-center justify-between gap-2 rounded-lg border p-3", value === o.v ? "border-primary bg-primary/5" : "border-border bg-white")}>
            <button type="button" role="radio" aria-checked={value === o.v} disabled={pending} data-testid={`dm-lp-${o.v}`}
              className="min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => {
                if (value === o.v) return;
                const prev = value;
                setValue(o.v);
                start(async () => {
                  const r = await setCampaignLpVariant(id, o.v);
                  if (!r.ok) { setValue(prev); return void toast.error(r.error); }
                  toast.success(`専用ページを「${o.title}」にしました`);
                });
              }}>
              <span className="block text-sm font-semibold">{value === o.v ? "● " : "○ "}{o.title}{pending && value === o.v ? <Loader2 className="ml-1 inline size-3.5 animate-spin" /> : null}</span>
              <span className="block text-xs text-slate-500">{o.desc}</span>
            </button>
            <a href={`/r/demo/${o.v}`} target="_blank" rel="noopener noreferrer" className="inline-flex shrink-0 items-center gap-1 text-xs text-accent-blue hover:underline">見本<ExternalLink className="size-3" aria-hidden /></a>
          </div>
        ))}
      </div>
    </div>
  );
}
