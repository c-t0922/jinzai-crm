"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Copy, KeyRound, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { issueKpiSheetKey, stopKpiSheet } from "@/server/domain/admin/kpi-sheet";

export function KpiSheetActions({ active }: { active: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [script, setScript] = useState<string | null>(null);

  const issue = () => {
    if (active && !window.confirm("合言葉を発行し直すと、今スプレッドシートに貼ってあるコードは使えなくなります（新しいコードに貼り替えが必要）。発行しますか？")) return;
    start(async () => {
      const r = await issueKpiSheetKey();
      if (!r.ok) return void toast.error(r.error);
      setScript(r.data.script);
      router.refresh();
    });
  };
  const stop = () => {
    if (!window.confirm("書き出しを止めますか？スプレッドシートの自動更新は失敗するようになります（書き出し済みのデータは残ります）。")) return;
    start(async () => {
      const r = await stopKpiSheet();
      if (!r.ok) return void toast.error(r.error);
      toast.success("書き出しを止めました");
      router.refresh();
    });
  };

  return (
    <div className="flex flex-wrap gap-2">
      <Button size="sm" disabled={pending} onClick={issue}>
        {pending ? <Loader2 className="animate-spin" /> : <KeyRound />} {active ? "合言葉を発行し直す" : "合言葉を発行してコードを表示"}
      </Button>
      {active && <Button size="sm" variant="outline" disabled={pending} onClick={stop}>書き出しを止める</Button>}
      <Dialog open={!!script} onOpenChange={(o) => !o && setScript(null)}>
        <DialogContent className="max-w-3xl" title="スプレッドシートに貼るコード" description="Apps Script に貼り付けて setup を実行してください。合言葉が入っているので、このコードは人に見せないでください。この画面を閉じると二度と表示されません。">
          <div className="space-y-3">
          <textarea readOnly value={script ?? ""} aria-label="Apps Script のコード" onFocus={(e) => e.currentTarget.select()}
            className="h-80 w-full resize-none rounded-md border border-border bg-slate-50 p-2 font-mono text-xs" />
          <div className="flex justify-end">
            <Button size="sm" onClick={() => navigator.clipboard?.writeText(script ?? "").then(() => toast.success("コピーしました"), () => toast.error("コピーできませんでした。枠内を選択してコピーしてください"))}>
              <Copy /> コードをコピー
            </Button>
          </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
