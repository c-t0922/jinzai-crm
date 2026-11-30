"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Pause, Play, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fmtNum } from "@/lib/format";
import { sendBatch, setCampaignStatus } from "@/server/domain/dm/actions";

/** 送信ボタン：25 通ずつ、今日の上限か対象がなくなるまで送る（画面を開いたまま） */
export function DmSendPanel({ id, status, queued, roomToday, senderOk }: { id: string; status: string; queued: number; roomToday: number; senderOk: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [progress, setProgress] = useState<number | null>(null);
  const willSend = Math.min(queued, roomToday);

  const run = () => start(async () => {
    let sent = 0, failed = 0;
    setProgress(0);
    for (let i = 0, retry = 0; i < 400; i++) {
      const r = await sendBatch(id);
      if (!r.ok) {
        if (i > 0 && retry < 2) { retry++; await new Promise((res) => setTimeout(res, 2000 * retry)); continue; }
        setProgress(null);
        toast.error(sent ? `${fmtNum(sent)}通送って止まりました：${r.error}` : r.error);
        router.refresh();
        return;
      }
      retry = 0;
      sent += r.data.sent; failed += r.data.failed;
      setProgress(sent + failed);
      if (r.data.sent + r.data.failed === 0) {
        const msg = r.data.reason === "daily_limit" ? "今日の送信上限に達しました。続きは明日送れます" : r.data.reason === "done" ? "すべて送信しました" : "送信を止めました";
        toast.success(`${fmtNum(sent)}通送信${failed ? `（失敗 ${fmtNum(failed)}通）` : ""}。${msg}${r.data.live ? "" : "（開発用のため実際には送っていません）"}`);
        break;
      }
    }
    setProgress(null);
    router.refresh();
  });

  return (
    <div className="flex flex-wrap items-center gap-2">
      {status === "ready" ? (
        <>
          <Button onClick={run} disabled={pending || !senderOk || willSend === 0} data-testid="dm-send">
            {pending ? <Loader2 className="animate-spin" /> : <Send />} {willSend ? `今日の分 ${fmtNum(willSend)} 通を送信` : queued ? "今日の上限に達しました" : "送信待ちはありません"}
          </Button>
          <Button variant="outline" disabled={pending} onClick={() => start(async () => {
            const r = await setCampaignStatus(id, "paused");
            if (!r.ok) toast.error(r.error);
            router.refresh();
          })}><Pause /> 一時停止</Button>
        </>
      ) : status === "paused" ? (
        <Button variant="outline" disabled={pending} onClick={() => start(async () => {
          const r = await setCampaignStatus(id, "ready");
          if (!r.ok) toast.error(r.error);
          router.refresh();
        })}><Play /> 再開</Button>
      ) : (
        <p className="text-sm text-slate-600">この配信はすべて送り終えました。新しい人に送るときは「新しい配信」を作成してください。</p>
      )}
      {progress !== null ? <span className="text-sm" role="status">送信中… {fmtNum(progress)} / {fmtNum(willSend)} 通（この画面を開いたままにしてください）</span> : null}
      {!senderOk ? <span className="text-xs text-rose-600">送信者情報が未設定のため送信できません</span> : null}
    </div>
  );
}
