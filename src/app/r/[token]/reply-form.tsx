"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarCheck2, CheckCircle2, Clock, Loader2, LockKeyhole, MessageCircleQuestion, Phone, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { CAREER_TIMING_LABEL, PREFERRED_TIME_LABEL } from "@/lib/dm-email";
import { bookSlot, markOpened, submitReply } from "./actions";

export type Day = { date: string; slots: { at: string; ok: boolean }[] };
type View = {
  response: string | null; lastName: string | null; bookedSlot: string | null; careerTiming: string | null;
  expiresAt: string | null; expired: boolean; slots: Day[];
  senderName: string; senderContact: string; senderAddress: string;
};
type Preferred = "weekday_day" | "weekday_evening" | "weekend" | "anytime";
type Timing = "asap" | "within_3m" | "if_good" | "info_only";
type Done = "booked" | "call_wanted" | "not_interested" | "opt_out" | null;

const WD = ["日", "月", "火", "水", "木", "金", "土"];
const jst = (iso: string) => {
  const d = new Date(new Date(iso).getTime() + 9 * 3600_000);
  return { m: d.getUTCMonth() + 1, d: d.getUTCDate(), w: WD[d.getUTCDay()], hh: String(d.getUTCHours()).padStart(2, "0"), mm: String(d.getUTCMinutes()).padStart(2, "0") };
};
const dayOf = (date: string) => jst(`${date}T00:00:00+09:00`);
const fmtSlot = (iso: string) => { const t = jst(iso); return `${t.m}月${t.d}日（${t.w}）${t.hh}:${t.mm}`; };
const fmtTime = (iso: string) => { const t = jst(iso); return `${t.hh}:${t.mm}`; };
const fmtDeadline = (iso: string) => { const t = jst(new Date(new Date(iso).getTime() - 1000).toISOString()); return `${t.m}月${t.d}日（${t.w}）`; };

/** お一人ずつの専用ページ（スカウト風のご案内＋カレンダー予約） */
export function ScoutPage({ token, initialMode, view }: { token: string; initialMode: "reply" | "stop"; view: View }) {
  const router = useRouter();
  const name = view.lastName ? `${view.lastName}` : null;
  const honor = name ? `${name}様` : "あなた";
  const booked0 = view.response === "call_wanted" && view.bookedSlot ? view.bookedSlot : null;
  const [mode, setMode] = useState(initialMode);
  const [done, setDone] = useState<Done>(booked0 ? "booked" : null);
  const [bookedAt, setBookedAt] = useState<string | null>(booked0);
  const firstDay = view.slots.find((d) => d.slots.some((s) => s.ok))?.date ?? view.slots[0]?.date ?? null;
  const [day, setDay] = useState<string | null>(booked0 ? (view.slots.find((d) => d.slots.some((s) => s.at === booked0))?.date ?? firstDay) : firstDay);
  const [slot, setSlot] = useState<string | null>(null);
  const [timing, setTiming] = useState<Timing | null>((view.careerTiming as Timing | null) ?? null);
  const [note, setNote] = useState("");
  const [preferred, setPreferred] = useState<Preferred>("anytime");
  const [openAlt, setOpenAlt] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const opened = useRef(false);

  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    void markOpened(token);
  }, [token]);

  const book = () => start(async () => {
    if (!slot) return;
    setError(null);
    const r = await bookSlot({ token, slot, timing, note });
    if (r.ok) {
      setBookedAt(r.slot);
      setDone("booked");
      setSlot(null);
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    if (r.reason === "full") {
      setError("申し訳ありません。その時間はちょうど埋まってしまいました。別の時間をお選びください。");
      setSlot(null);
      router.refresh();
    } else if (r.reason === "expired") setError("ご案内の受付期限を過ぎています。お手数ですが、下記の問い合わせ先までご連絡ください。");
    else setError("うまく受け付けられませんでした。時間をおいてもう一度お試しください。");
  });

  const send = (response: "call_wanted" | "not_interested" | "opt_out") => start(async () => {
    setError(null);
    const r = await submitReply({ token, response, preferred: response === "call_wanted" ? preferred : null });
    if (r.ok) {
      setDone(response);
      setBookedAt(null);
    } else setError("うまく受け付けられませんでした。時間をおいてもう一度お試しください。");
  });

  const daySlots = view.slots.find((d) => d.date === day)?.slots ?? [];

  return (
    <main className="min-h-dvh bg-surface text-foreground">
      <header className="border-b border-border bg-white">
        <div className="mx-auto flex max-w-xl items-center justify-between gap-3 px-4 py-3">
          <p className="truncate text-sm font-semibold text-primary">{view.senderName}</p>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-border bg-surface px-2.5 py-1 text-[11px] text-slate-600">
            <LockKeyhole className="size-3" aria-hidden /> {honor}専用ページ
          </span>
        </div>
      </header>

      <section className="bg-primary text-white">
        <div className="mx-auto max-w-xl px-4 pb-12 pt-8">
          <p className="inline-flex items-center gap-1.5 text-xs font-medium tracking-[0.2em] text-blue-100"><Sparkles className="size-3.5" aria-hidden /> 特別なご案内</p>
          <h1 className="mt-3 text-[28px] font-bold leading-tight" data-testid="lp-name">{name ? <>{name} <span className="text-xl font-semibold">様へ</span></> : "あなたへ"}</h1>
          <p className="mt-3 text-sm leading-relaxed text-blue-50">このページは、{honor}のためだけにご用意しました。<br />お仕事・転職について、専任の担当者が個別にご相談をお受けします。</p>
          {view.expiresAt ? (
            <p className="mt-4 inline-flex items-center gap-1.5 rounded-md bg-white/10 px-2.5 py-1 text-xs text-white ring-1 ring-white/20">
              <Clock className="size-3.5" aria-hidden /> ご案内の有効期限：{fmtDeadline(view.expiresAt)}まで
            </p>
          ) : null}
        </div>
      </section>

      <div className="mx-auto -mt-6 max-w-xl space-y-4 px-4 pb-10">
        {mode === "stop" && !done ? (
          <section className="rounded-xl border border-border bg-white p-5 shadow-card">
            <h2 className="text-base font-semibold">配信の停止</h2>
            <p className="mt-2 text-sm text-slate-600">今後、ご案内をお送りしないようにします。よろしければ下のボタンを押してください。</p>
            <Button className="mt-4 w-full" size="lg" variant="outline" disabled={pending} onClick={() => send("opt_out")}>
              {pending ? <Loader2 className="animate-spin" /> : null} 配信を停止する
            </Button>
            <button type="button" className="mt-3 w-full text-center text-xs text-slate-500 underline" onClick={() => setMode("reply")}>ご案内を見る</button>
          </section>
        ) : done && done !== "booked" ? (
          <section className="rounded-xl border border-border bg-white p-6 text-center shadow-card" role="status">
            <CheckCircle2 className="mx-auto size-10 text-emerald-600" aria-hidden />
            <h2 className="mt-3 text-lg font-semibold">{done === "call_wanted" ? "ありがとうございます" : done === "opt_out" ? "配信を停止しました" : "承知しました"}</h2>
            <p className="mt-2 text-sm text-slate-600">
              {done === "call_wanted"
                ? `担当者から${preferred === "anytime" ? "" : `${PREFERRED_TIME_LABEL[preferred]}に`}お電話いたします。しばらくお待ちください。`
                : "今後、このようなご案内はお送りしません。"}
            </p>
            {done === "call_wanted" ? <button type="button" className="mt-4 text-xs text-accent-blue underline" onClick={() => setDone(null)}>カレンダーで日時を予約する</button> : null}
          </section>
        ) : (
          <>
            {done === "booked" && bookedAt ? (
              <section className="rounded-xl border border-emerald-200 bg-white p-6 text-center shadow-card" role="status" data-testid="lp-booked">
                <CalendarCheck2 className="mx-auto size-10 text-emerald-600" aria-hidden />
                <h2 className="mt-3 text-lg font-semibold">ご予約を受け付けました</h2>
                <p className="mt-3 text-2xl font-bold tabular text-primary">{fmtSlot(bookedAt)}</p>
                <p className="mt-3 text-sm leading-relaxed text-slate-600">この時間に、担当者から{honor}へお電話いたします。<br />お問い合わせの際にいただいたお電話番号へおかけします。</p>
                <button type="button" className="mt-4 text-xs text-accent-blue underline" onClick={() => { setDone(null); setDay(firstDay); }}>日時を変更する</button>
              </section>
            ) : null}

            {done !== "booked" ? (
              <section className="rounded-xl border border-border bg-white p-5 shadow-card">
                <h2 className="text-xs font-semibold tracking-wider text-slate-500">担当者からのメッセージ</h2>
                <div className="mt-3 space-y-3 text-[15px] leading-relaxed text-slate-800">
                  <p>{honor}、以前は住まいのご相談でお問い合わせいただき、ありがとうございました。</p>
                  <p>このたび、お仕事・転職のご相談を専任の担当者がマンツーマンでお受けするサービスを始め、{honor}に個別にご案内しています。</p>
                  <p>これまでのご経験やお住まいの地域、ご希望の働き方をうかがい、{honor}に合うお仕事を一緒にお探しします。</p>
                </div>
                <ul className="mt-5 grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {[
                    { icon: Sparkles, t: "ご相談は無料", s: "費用は一切かかりません" },
                    { icon: Phone, t: "お電話で15分ほど", s: "ご予約の時間にお電話します" },
                    { icon: MessageCircleQuestion, t: "情報収集だけでもOK", s: "無理におすすめしません" },
                  ].map(({ icon: Icon, t, s }) => (
                    <li key={t} className="flex items-start gap-2.5 rounded-lg bg-surface p-3 sm:flex-col sm:gap-1.5">
                      <Icon className="mt-0.5 size-4 shrink-0 text-accent-blue" aria-hidden />
                      <span><span className="block text-sm font-semibold">{t}</span><span className="block text-xs text-slate-500">{s}</span></span>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {view.expired ? (
              <section className="rounded-xl border border-border bg-white p-5 shadow-card">
                <h2 className="text-base font-semibold">ご案内の受付期限を過ぎました</h2>
                <p className="mt-2 text-sm text-slate-600">ご相談をご希望の場合は、お手数ですが {view.senderContact} までご連絡ください。</p>
              </section>
            ) : done !== "booked" ? (
              <section id="booking" className="rounded-xl border border-border bg-white p-5 shadow-card" aria-labelledby="booking-title">
                <h2 id="booking-title" className="text-lg font-bold">ご都合のよい日時をお選びください</h2>
                <p className="mt-1 text-sm text-slate-600">選んだ時間に、担当者からお電話します。</p>

                <h3 className="mt-5 text-xs font-semibold text-slate-500"><span className="mr-1.5 inline-grid size-5 place-items-center rounded-full bg-primary text-[11px] text-white">1</span>日付</h3>
                {view.slots.length === 0 ? (
                  <p className="mt-2 rounded-md bg-surface p-3 text-sm text-slate-600">ただいまご予約いただける日時がありません。下の「日時を決めずに相談したい」からお申し込みください。</p>
                ) : (
                  <div className="-mx-1 mt-2 flex gap-2 overflow-x-auto px-1 pb-1" role="radiogroup" aria-label="日付">
                    {view.slots.map((d) => {
                      const t = dayOf(d.date);
                      const any = d.slots.some((s) => s.ok);
                      const sel = d.date === day;
                      return (
                        <button key={d.date} type="button" role="radio" aria-checked={sel} disabled={!any}
                          onClick={() => { setDay(d.date); setSlot(null); }}
                          className={cn("flex w-14 shrink-0 flex-col items-center rounded-lg border py-2 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                            sel ? "border-primary bg-primary text-white" : "border-border bg-white hover:border-accent-blue",
                            !any && "cursor-not-allowed bg-surface text-slate-400 hover:border-border")}>
                          <span className={cn("text-[11px]", sel ? "text-blue-100" : t.w === "土" ? "text-blue-600" : t.w === "日" ? "text-rose-600" : "text-slate-500", !any && "text-slate-400")}>{t.m}月</span>
                          <span className="text-lg font-bold leading-6 tabular">{t.d}</span>
                          <span className={cn("text-[11px]", sel ? "text-blue-100" : "text-slate-500")}>{any ? t.w : "満席"}</span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {day ? (
                  <>
                    <h3 className="mt-5 text-xs font-semibold text-slate-500"><span className="mr-1.5 inline-grid size-5 place-items-center rounded-full bg-primary text-[11px] text-white">2</span>時間</h3>
                    <div className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="時間">
                      {daySlots.map((s) => (
                        <button key={s.at} type="button" role="radio" aria-checked={slot === s.at} disabled={!s.ok} onClick={() => setSlot(s.at)}
                          className={cn("h-11 rounded-md border text-sm font-medium tabular transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                            slot === s.at ? "border-primary bg-primary text-white" : "border-border bg-white hover:border-accent-blue hover:text-accent-blue",
                            !s.ok && "cursor-not-allowed bg-surface text-slate-400 line-through hover:border-border hover:text-slate-400")}>
                          {fmtTime(s.at)}
                        </button>
                      ))}
                    </div>
                  </>
                ) : null}

                <h3 className="mt-5 text-xs font-semibold text-slate-500"><span className="mr-1.5 inline-grid size-5 place-items-center rounded-full bg-slate-300 text-[11px] text-white">3</span>よろしければ教えてください（任意）</h3>
                <p className="mt-2 text-sm">お仕事を変える時期のイメージ</p>
                <div className="mt-1.5 flex flex-wrap gap-2" role="radiogroup" aria-label="お仕事を変える時期">
                  {(Object.entries(CAREER_TIMING_LABEL) as [Timing, string][]).map(([v, l]) => (
                    <button key={v} type="button" role="radio" aria-checked={timing === v} onClick={() => setTiming(timing === v ? null : v)}
                      className={cn("rounded-full border px-3 py-1.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        timing === v ? "border-accent-blue bg-blue-50 text-accent-blue" : "border-border bg-white text-slate-700 hover:border-accent-blue")}>{l}</button>
                  ))}
                </div>
                <label htmlFor="lp-note" className="mt-4 block text-sm">気になること・ご希望</label>
                <Textarea id="lp-note" className="mt-1.5" rows={3} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="例：土日休みの仕事を探している／今の年収を上げたい" />

                {error ? <p role="alert" className="mt-4 rounded-md bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}
                <Button className="mt-5 h-12 w-full text-base" disabled={!slot || pending} onClick={book} data-testid="lp-book">
                  {pending ? <Loader2 className="animate-spin" /> : <CalendarCheck2 />}
                  {slot ? `${fmtSlot(slot)} で予約する` : "日付と時間を選んでください"}
                </Button>
                <p className="mt-2 text-center text-xs text-slate-500">お問い合わせの際にいただいたお電話番号へおかけします</p>
              </section>
            ) : null}

            {!view.expired && done !== "booked" ? (
              <section className="rounded-xl border border-border bg-white p-5 shadow-card">
                <button type="button" className="flex w-full items-center justify-between text-left text-sm font-semibold" aria-expanded={openAlt} onClick={() => setOpenAlt((v) => !v)}>
                  日時を決めずに相談したい
                  <span className="text-xs font-normal text-accent-blue">{openAlt ? "閉じる" : "開く"}</span>
                </button>
                {openAlt ? (
                  <div className="mt-3">
                    <fieldset className="space-y-2">
                      <legend className="text-sm text-slate-600">つながりやすい時間帯</legend>
                      {Object.entries(PREFERRED_TIME_LABEL).map(([v, l]) => (
                        <label key={v} className="flex cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-2.5 text-sm has-[:checked]:border-accent-blue has-[:checked]:bg-blue-50">
                          <input type="radio" name="preferred" value={v} checked={preferred === v} onChange={() => setPreferred(v as Preferred)} />
                          {l}
                        </label>
                      ))}
                    </fieldset>
                    <Button className="mt-3 w-full" variant="outline" size="lg" disabled={pending} onClick={() => send("call_wanted")} data-testid="reply-call">
                      {pending ? <Loader2 className="animate-spin" /> : <Phone />} 電話で話を聞きたい
                    </Button>
                  </div>
                ) : null}
              </section>
            ) : null}

            <div className="flex justify-center gap-6 text-xs text-slate-500">
              <button type="button" className="underline" disabled={pending} onClick={() => send("not_interested")}>今は必要ない</button>
              <button type="button" className="underline" onClick={() => setMode("stop")}>配信停止</button>
            </div>
          </>
        )}

        <footer className="pt-4 text-[11px] leading-relaxed text-slate-500">
          送信者：{view.senderName}<br />住所：{view.senderAddress}<br />お問い合わせ：{view.senderContact}
        </footer>
      </div>
    </main>
  );
}
