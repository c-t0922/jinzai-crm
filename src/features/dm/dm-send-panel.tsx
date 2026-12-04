"use client";
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Pause, Play, RotateCcw, Send, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { fmtNum } from "@/lib/format";
import { defaultSendCount } from "@/lib/dm-progress";
import { cn } from "@/lib/utils";
import { LP_VARIANT_LABEL, type SmsTemplate } from "@/lib/sms-templates";
import { buildDmSms, smsSegments } from "@/lib/dm-sms";
import { retryFailed, sendBatch, sendSmsBatch, setCampaignStatus } from "@/server/domain/dm/actions";

const sleep = (ms: number) => new Promise((res) => setTimeout(res, ms));

/**
 * 送信（P2-DM-14）。「今回送信する人数」を決めて、未送信の人だけに送る。何回でも追加配信でき、全員に送り切ると配信完了。
 * メールは 25 通ずつ続けて、SMS は「送信間隔」秒あけて 1 台 1 通ずつ（画面を開いたまま）。途中で止められる。
 * 同じ人に 2 回送らないことは DB 側で保証する（別の画面で同時に押しても重複しない）。
 */
export function DmSendPanel({ id, channel, status, queued, failedRetryable, sentSoFar, roomToday, senderOk, templates = [], campaignBody = "", senderName = "", origin = "" }: {
  id: string; channel: "email" | "sms"; status: string; queued: number; failedRetryable: number; sentSoFar: number; roomToday: number; senderOk: boolean;
  templates?: SmsTemplate[]; campaignBody?: string; senderName?: string; origin?: string;
}) {
  // 送る文面のパターン（P2-DM-20）。SMS で定型文があるときは、最初の 2 つ（A・B）を選んだ状態にする。空＝配信の本文
  const usable = channel === "sms" ? templates : [];
  const [patterns, setPatterns] = useState<string[]>(() => usable.slice(0, 2).map((t) => t.id));
  const chosen = usable.filter((t) => patterns.includes(t.id));
  const toggle = (tid: string) => setPatterns((p) => (p.includes(tid) ? p.filter((x) => x !== tid) : [...p, tid]));
  const router = useRouter();
  const [pending, start] = useTransition();
  const [progress, setProgress] = useState<number | null>(null);
  const [waitLeft, setWaitLeft] = useState<number | null>(null);
  const maxNow = defaultSendCount(queued, roomToday);
  // 未入力（null）のときは最大（未送信と今日の残りの小さいほう）。送れる人数が変わっても追従する
  const [input, setCount] = useState<number | null>(null);
  const count = input ?? maxNow;
  const stopRef = useRef(false);
  const unit = channel === "sms" ? "件" : "通";
  const n = Math.min(Math.max(Math.floor(count || 0), 0), maxNow);
  const label = sentSoFar > 0 ? "追加配信" : "配信する";

  const run = () => start(async () => {
    stopRef.current = false;
    let sent = 0, failed = 0;
    setProgress(0);
    for (let i = 0, retry = 0; i < 5000; i++) {
      const left = n - sent - failed;
      if (left <= 0) {
        toast.success(`今回の ${fmtNum(sent)}${unit}を送信しました${failed ? `（失敗 ${fmtNum(failed)}${unit}）` : ""}`);
        break;
      }
      if (stopRef.current) {
        toast.success(`${fmtNum(sent)}${unit}送信して止めました。残りは「${label === "配信する" ? "追加配信" : label}」でいつでも送れます`);
        break;
      }
      const r = channel === "sms" ? await sendSmsBatch(id, left, chosen.map((t) => t.id)) : await sendBatch(id, left);
      if (!r.ok) {
        if (i > 0 && retry < 2) { retry++; await sleep(2000 * retry); continue; }
        toast.error(sent ? `${fmtNum(sent)}${unit}送って止まりました：${r.error}` : r.error);
        break;
      }
      retry = 0;
      sent += r.data.sent; failed += r.data.failed;
      setProgress(sent + failed);
      if (r.data.sent + r.data.failed === 0) {
        const msg = {
          daily_limit: "今日の送信上限に達しました。続きは明日送れます",
          done: "対象者全員に送り終えました（配信完了）",
          failed_left: "未送信の人はいません。失敗した人は「失敗した人に再送」で送れます",
          busy: "残りの人は別の画面で送信中です",
          paused: "一時停止中です",
          ready: "送信を止めました",
        }[r.data.reason ?? "ready"];
        toast.success(`${fmtNum(sent)}${unit}送信${failed ? `（失敗 ${fmtNum(failed)}${unit}）` : ""}。${msg}${r.data.live ? "" : "（開発用のため実際には送っていません）"}`);
        break;
      }
      // SMS は間隔をあける（キャリアの迷惑判定を避ける）。今回分を送り終えたら待たない
      if ("intervalSeconds" in r.data && typeof r.data.intervalSeconds === "number" && n - sent - failed > 0) {
        for (let w: number = r.data.intervalSeconds; w > 0 && !stopRef.current; w--) {
          setWaitLeft(w);
          await sleep(1000);
        }
        setWaitLeft(null);
      }
    }
    setProgress(null);
    setWaitLeft(null);
    router.refresh();
  });

  const retry = () => start(async () => {
    const r = await retryFailed(id);
    if (!r.ok) return void toast.error(r.error);
    toast.success(r.data ? `失敗した ${fmtNum(r.data)} 人を未送信に戻しました。「追加配信」で送ってください` : "再送できる人はいません");
    router.refresh();
  });

  if (status === "done") {
    return <p className="text-sm text-slate-600" data-testid="dm-done-note">対象者全員への配信が完了しました。別の人に送るときは「新しい配信」を作成してください。</p>;
  }
  if (status === "paused") {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" disabled={pending} onClick={() => start(async () => {
          const r = await setCampaignStatus(id, "ready");
          if (!r.ok) toast.error(r.error);
          router.refresh();
        })}><Play /> 再開</Button>
        <span className="text-sm text-slate-600">一時停止中です。再開すると残りの人に送れます。</span>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {usable.length ? (
        <div className="space-y-2 rounded-md border border-border p-3" data-testid="dm-patterns">
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="送る文面">
            <span className="mr-1 text-xs font-medium text-slate-600">送る文面</span>
            <button type="button" aria-pressed={!chosen.length} disabled={pending} onClick={() => setPatterns([])}
              className={cn("rounded-full border px-3 py-1 text-xs focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none", !chosen.length ? "border-accent-blue bg-blue-50 text-accent-blue" : "border-border bg-white text-slate-600 hover:bg-slate-50")}>配信の本文</button>
            {usable.map((t) => (
              <button key={t.id} type="button" aria-pressed={patterns.includes(t.id)} disabled={pending} onClick={() => toggle(t.id)} title={t.body}
                className={cn("max-w-full truncate rounded-full border px-3 py-1 text-xs focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none", patterns.includes(t.id) ? "border-accent-blue bg-blue-50 text-accent-blue" : "border-border bg-white text-slate-600 hover:bg-slate-50")}>
                {patterns.includes(t.id) ? "✓ " : ""}{t.label}
              </button>
            ))}
          </div>
          <p className="text-xs text-slate-600" data-testid="dm-patterns-note">
            {chosen.length === 0 ? "配信を作ったときの本文で送ります。"
              : chosen.length === 1 ? `全員に「${chosen[0].label}」で送ります。`
              : `${chosen.map((t) => `「${t.label}」`).join("・")}を同じ人数ずつ交互に送ります。パターン別の反応は下の表で比べられます。`}
          </p>
          {chosen.length ? (
            <ul className="space-y-1">
              {chosen.map((t) => (
                <li key={t.id} className="rounded bg-slate-50 px-2 py-1 text-xs text-slate-700">
                  <span className="font-medium">{t.label}</span>{t.lpVariant ? <span className="text-slate-500">（専用ページ {LP_VARIANT_LABEL[t.lpVariant]}）</span> : null}：{t.body}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); if (n > 0) run(); }}>
        <Field label="今回送信する人数" htmlFor="dm-count">
          <div className="flex items-center gap-1.5">
            <Input id="dm-count" type="number" inputMode="numeric" min={1} max={Math.max(maxNow, 1)} className="w-32 tabular" value={count || ""}
              disabled={pending || maxNow === 0} onChange={(e) => setCount(Number(e.target.value))} />
            <span className="text-sm text-slate-600">人</span>
            {maxNow > 0 && count !== maxNow ? (
              <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => setCount(null)}>最大（{fmtNum(maxNow)}）</Button>
            ) : null}
          </div>
        </Field>
        <Button type="submit" disabled={pending || !senderOk || n === 0} data-testid="dm-send">
          {pending && progress !== null ? <Loader2 className="animate-spin" /> : <Send />}
          {queued === 0 ? "未送信の人はいません" : roomToday === 0 ? "今日の上限に達しました" : `${fmtNum(n)} 人に${label}`}
        </Button>
        {pending && progress !== null ? (
          <Button type="button" variant="outline" onClick={() => { stopRef.current = true; }}><Square /> 送信を止める</Button>
        ) : (
          <Button type="button" variant="outline" disabled={pending} onClick={() => start(async () => {
            const r = await setCampaignStatus(id, "paused");
            if (!r.ok) toast.error(r.error);
            router.refresh();
          })}><Pause /> 一時停止</Button>
        )}
      </form>
      <p className="text-xs text-slate-500">未送信 {fmtNum(queued)} 人のうち、今日はあと {fmtNum(roomToday)} {unit}まで送れます。送った人には同じ配信を二度送りません。</p>
      {count > maxNow && maxNow > 0 ? <p className="text-xs text-amber-700">今日送れるのは {fmtNum(maxNow)} 人までです。{fmtNum(maxNow)} 人に送ります。</p> : null}
      {progress !== null ? (
        <p className="text-sm" role="status">
          送信中… {fmtNum(progress)} / {fmtNum(n)} {unit}{waitLeft !== null ? `（次の送信まで ${waitLeft} 秒）` : ""}（この画面を開いたままにしてください）
        </p>
      ) : null}
      {channel === "sms" ? (
        <details className="rounded-md border border-border bg-slate-50 p-3 text-sm" open data-testid="dm-body-preview">
          <summary className="cursor-pointer text-xs font-medium text-slate-600">本文を確認（届く形・例：山田様）</summary>
          <div className="mt-2 grid grid-cols-1 gap-3 md:grid-cols-2">
            {(chosen.length ? chosen.map((t) => ({ key: t.id, label: t.label, body: t.body })) : [{ key: "_body", label: "配信の本文", body: campaignBody }]).map((x) => {
              const full = buildDmSms({ body: x.body, lastName: "山田", senderName: senderName || "（送信者名）", origin: origin || "https://example.com", token: "x".repeat(10) });
              return (
                <div key={x.key} className="rounded-md border border-border bg-white p-3">
                  <p className="text-xs font-medium text-slate-600">{x.label}<span className="ml-2 font-normal text-slate-500 tabular">{[...full].length}文字・約{smsSegments(full)}通分</span></p>
                  <p className="mt-1.5 whitespace-pre-wrap break-all text-slate-700">{full}</p>
                </div>
              );
            })}
          </div>
        </details>
      ) : null}
      {failedRetryable > 0 ? (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm">
          <span>送信に失敗した人が {fmtNum(failedRetryable)} 人います（配信済みには数えていません）。</span>
          <Button type="button" variant="outline" size="sm" disabled={pending} onClick={retry} data-testid="dm-retry"><RotateCcw /> 失敗した人に再送</Button>
        </div>
      ) : null}
      {!senderOk ? <p className="text-xs text-rose-600">送信者情報または送信の設定が未完了のため送信できません</p> : null}
    </div>
  );
}
