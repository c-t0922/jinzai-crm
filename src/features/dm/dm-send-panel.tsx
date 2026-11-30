"use client";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Pause, Play, Send, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fmtNum } from "@/lib/format";
import { sendBatch, sendSmsBatch, setCampaignStatus } from "@/server/domain/dm/actions";

const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));

/**
 * 送信ボタン。メールは 25 通ずつ続けて、SMS は「送信間隔」秒あけて 1 台 1 通ずつ、
 * 今日の上限か対象がなくなるまで送る（画面を開いたまま）。SMS は途中で止められる。
 */
export function DmSendPanel({ id, channel, status, queued, roomToday, senderOk }: {
  id: string; channel: "email" | "sms"; status: string; queued: number; roomToday: number; senderOk: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [progress, setProgress] = useState<number | null>(null);
  const [waitLeft, setWaitLeft] = useState<number | null>(null);
  const stopRef = useRef(false);
  const willSend = Math.min(queued, roomToday);
  const unit = channel === "sms" ? "件" : "通";

  const run = () => start(async () => {
    stopRef.current = false;
    let sent = 0, failed = 0;
    setProgress(0);
    for (let i = 0, retry = 0; i < 2000; i++) {
      if (stopRef.current) {
        toast.success(`${fmtNum(sent)}${unit}送信して止めました。続きは「送信」を押すと再開します`);
        break;
      }
      const r = channel === "sms" ? await sendSmsBatch(id) : await sendBatch(id);
      if (!r.ok) {
        if (i > 0 && retry < 2) { retry++; await sleep(2000 * retry); continue; }
        toast.error(sent ? `${fmtNum(sent)}${unit}送って止まりました：${r.error}` : r.error);
        break;
      }
      retry = 0;
      sent += r.data.sent; failed += r.data.failed;
      setProgress(sent + failed);
      if (r.data.sent + r.data.failed === 0) {
        const msg = r.data.reason === "daily_limit" ? "今日の送信上限に達しました。続きは明日送れます" : r.data.reason === "done" ? "すべて送信しました" : "送信を止めました";
        toast.success(`${fmtNum(sent)}${unit}送信${failed ? `（失敗 ${fmtNum(failed)}${unit}）` : ""}。${msg}${r.data.live ? "" : "（開発用のため実際には送っていません）"}`);
        break;
      }
      // SMS は間隔をあける（キャリアの迷惑判定を避ける）
      if ("intervalSeconds" in r.data && typeof r.data.intervalSeconds === "number") {
        for (let left: number = r.data.intervalSeconds; left > 0 && !stopRef.current; left--) {
          setWaitLeft(left);
          await sleep(1000);
        }
        setWaitLeft(null);
      }
    }
    setProgress(null);
    setWaitLeft(null);
    router.refresh();
  });

  return (
    <div className="flex flex-wrap items-center gap-2">
      {status === "ready" ? (
        <>
          <Button onClick={run} disabled={pending || !senderOk || willSend === 0} data-testid="dm-send">
            {pending ? <Loader2 className="animate-spin" /> : <Send />} {willSend ? `今日の分 ${fmtNum(willSend)} ${unit}を送信` : queued ? "今日の上限に達しました" : "送信待ちはありません"}
          </Button>
          {pending && channel === "sms" ? (
            <Button variant="outline" onClick={() => { stopRef.current = true; }}><Square /> 送信を止める</Button>
          ) : (
            <Button variant="outline" disabled={pending} onClick={() => start(async () => {
              const r = await setCampaignStatus(id, "paused");
              if (!r.ok) toast.error(r.error);
              router.refresh();
            })}><Pause /> 一時停止</Button>
          )}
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
      {progress !== null ? (
        <span className="text-sm" role="status">
          送信中… {fmtNum(progress)} / {fmtNum(willSend)} {unit}{waitLeft !== null ? `（次の送信まで ${waitLeft} 秒）` : ""}（この画面を開いたままにしてください）
        </span>
      ) : null}
      {!senderOk ? <span className="text-xs text-rose-600">送信者情報または送信の設定が未完了のため送信できません</span> : null}
    </div>
  );
}
