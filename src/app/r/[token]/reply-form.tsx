"use client";
import { useState, useTransition } from "react";
import { CheckCircle2, Loader2, Phone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PREFERRED_TIME_LABEL } from "@/lib/dm-email";
import { submitReply } from "./actions";

type Preferred = "weekday_day" | "weekday_evening" | "weekend" | "anytime";
type Done = "call_wanted" | "not_interested" | "opt_out" | null;

export function ReplyForm({ token, initialMode, current }: { token: string; initialMode: "reply" | "stop"; current: string | null }) {
  const [mode, setMode] = useState(initialMode);
  const [preferred, setPreferred] = useState<Preferred>("anytime");
  const [done, setDone] = useState<Done>(null);
  const [error, setError] = useState(false);
  const [pending, start] = useTransition();
  const send = (response: Exclude<Done, null>) => start(async () => {
    setError(false);
    const r = await submitReply({ token, response, preferred: response === "call_wanted" ? preferred : null });
    if (r.ok) setDone(response);
    else setError(true);
  });

  if (done) {
    return (
      <div className="mt-4 text-center" role="status">
        <CheckCircle2 className="mx-auto size-10 text-emerald-600" aria-hidden />
        <h1 className="mt-3 text-lg font-semibold">
          {done === "call_wanted" ? "ありがとうございます" : done === "opt_out" ? "配信を停止しました" : "承知しました"}
        </h1>
        <p className="mt-2 text-sm text-slate-600">
          {done === "call_wanted"
            ? `担当者から${preferred === "anytime" ? "" : `${PREFERRED_TIME_LABEL[preferred]}に`}お電話いたします。しばらくお待ちください。`
            : "今後、このようなご案内メールはお送りしません。"}
        </p>
      </div>
    );
  }

  if (mode === "stop") {
    return (
      <div className="mt-2">
        <h1 className="text-lg font-semibold">メールの配信停止</h1>
        <p className="mt-2 text-sm text-slate-600">今後、ご案内メールをお送りしないようにします。よろしければ下のボタンを押してください。</p>
        <Button className="mt-4 w-full" size="lg" variant="outline" disabled={pending} onClick={() => send("opt_out")}>
          {pending ? <Loader2 className="animate-spin" /> : null} 配信を停止する
        </Button>
        <button type="button" className="mt-3 w-full text-center text-xs text-slate-500 underline" onClick={() => setMode("reply")}>お電話での相談をご希望の方はこちら</button>
        {error ? <p role="alert" className="mt-3 text-sm text-rose-600">うまく受け付けられませんでした。時間をおいてもう一度お試しください。</p> : null}
      </div>
    );
  }

  return (
    <div className="mt-2">
      <h1 className="text-lg font-semibold">お電話でのご相談</h1>
      {current === "call_wanted" ? <p className="mt-2 rounded-md bg-emerald-50 p-2 text-sm text-emerald-800">すでにお申し込みを受け付けています。時間帯の変更もできます。</p> : null}
      <p className="mt-2 text-sm text-slate-600">ご都合のよい時間帯を選んで「電話で話を聞きたい」を押してください。担当者からお電話します。</p>
      <fieldset className="mt-4 space-y-2">
        <legend className="sr-only">ご希望の時間帯</legend>
        {Object.entries(PREFERRED_TIME_LABEL).map(([v, l]) => (
          <label key={v} className="flex cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-2.5 text-sm has-[:checked]:border-accent-blue has-[:checked]:bg-blue-50">
            <input type="radio" name="preferred" value={v} checked={preferred === v} onChange={() => setPreferred(v as Preferred)} />
            {l}
          </label>
        ))}
      </fieldset>
      <Button className="mt-4 w-full" size="lg" disabled={pending} onClick={() => send("call_wanted")} data-testid="reply-call">
        {pending ? <Loader2 className="animate-spin" /> : <Phone />} 電話で話を聞きたい
      </Button>
      <div className="mt-4 flex justify-between text-xs text-slate-500">
        <button type="button" className="underline" disabled={pending} onClick={() => send("not_interested")}>今は必要ない</button>
        <button type="button" className="underline" onClick={() => setMode("stop")}>配信停止</button>
      </div>
      {error ? <p role="alert" className="mt-3 text-sm text-rose-600">うまく受け付けられませんでした。時間をおいてもう一度お試しください。</p> : null}
    </div>
  );
}
