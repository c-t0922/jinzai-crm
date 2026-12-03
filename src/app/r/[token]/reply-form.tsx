"use client";
import { Suspense, use, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CalendarCheck2, Check, Clock, Loader2, LockKeyhole, Phone, Video } from "lucide-react";
import { Textarea } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { CAREER_TIMING_LABEL, PREFERRED_TIME_LABEL } from "@/lib/dm-email";
import { bookSlot, markOpened, submitReply } from "./actions";

export type Day = { date: string; slots: { at: string; ok: boolean; left?: number }[] };
type View = {
  test?: boolean; response: string | null; lastName: string | null; bookedSlot: string | null; careerTiming: string | null; meetUrl?: string | null;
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
/** 招待番号：リンクのトークンから作る表示用の番号（トークン自体は表示しない） */
const inviteNo = (token: string) => {
  let h = 2166136261;
  for (const ch of token) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const n = String((h >>> 0) % 1_000_000).padStart(6, "0");
  return `${n.slice(0, 3)}-${n.slice(3)}`;
};

/** 金の細線つきの見出し */
function Ornament({ children, dark }: { children: React.ReactNode; dark?: boolean }) {
  return (
    <div className="flex items-center justify-center gap-3">
      <span className={cn("h-px w-8", dark ? "bg-lp-gold-line" : "bg-lp-gold-line")} aria-hidden />
      <span className={cn("text-[11px] font-medium tracking-[0.32em]", "text-lp-gold")}>{children}</span>
      <span className={cn("h-px w-8", dark ? "bg-lp-gold-line" : "bg-lp-gold-line")} aria-hidden />
    </div>
  );
}

/** お一人ずつの専用ページ（招待状風のご案内＋カレンダー予約） */
/** 予約枠の読み込み中（担当者の空き状況を確認している間） */
function SlotsLoading() {
  return (
    <div role="status" aria-live="polite" data-testid="lp-slots-loading">
      <h3 className="text-xs font-semibold tracking-wider text-lp-gold">1　日付</h3>
      <p className="mt-3 flex items-center gap-2 rounded-md bg-lp-ivory p-3 text-sm text-slate-600"><Loader2 className="size-4 animate-spin" aria-hidden />空いている日時を確認しています…</p>
    </div>
  );
}

/** 日付と時間の選択。担当者の予定で埋まっている時間は、サーバー側で除いてある（P2-DM-15） */
function SlotPicker({ slots, slot, setSlot }: { slots: Promise<Day[]>; slot: string | null; setSlot: (s: string | null) => void }) {
  const days = use(slots);
  const firstDay = days.find((d) => d.slots.some((s) => s.ok))?.date ?? days[0]?.date ?? null;
  const [day, setDay] = useState<string | null>(firstDay);
  const daySlots = days.find((d) => d.date === day)?.slots ?? [];
  return (
    <>
      <h3 className="text-xs font-semibold tracking-wider text-lp-gold">1　日付</h3>
      {days.length === 0 ? (
        <p className="mt-2 rounded-md bg-lp-ivory p-3 text-sm text-slate-600">ただいまご予約いただける日時がございません。下の「日時を決めずに相談したい」からお申し込みください。</p>
      ) : (
        <div className="-mx-1 mt-3 flex gap-2 overflow-x-auto px-1 pb-2" role="radiogroup" aria-label="日付">
          {days.map((d) => {
            const t = dayOf(d.date);
            const any = d.slots.some((s) => s.ok);
            const sel = d.date === day;
            return (
              <button key={d.date} type="button" role="radio" aria-checked={sel} disabled={!any}
                onClick={() => { setDay(d.date); setSlot(null); }}
                className={cn("flex w-[58px] shrink-0 flex-col items-center rounded-xl border py-2.5 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  sel ? "border-lp-ink bg-lp-ink text-white ring-2 ring-lp-gold-line ring-offset-1" : "border-lp-gold-soft bg-white hover:border-lp-gold",
                  !any && "cursor-not-allowed bg-slate-50 text-slate-400 hover:border-lp-gold-soft")}>
                <span className={cn("text-[10px]", sel ? "text-lp-gold" : "text-slate-500")}>{t.m}月</span>
                <span className="font-mincho text-xl font-semibold leading-7 tabular">{t.d}</span>
                <span className={cn("text-[11px]", sel ? "text-white/80" : t.w === "土" ? "text-blue-700" : t.w === "日" ? "text-rose-700" : "text-slate-500")}>{any ? t.w : "満席"}</span>
              </button>
            );
          })}
        </div>
      )}

      {day ? (
        <>
          <h3 className="mt-5 text-xs font-semibold tracking-wider text-lp-gold">2　時間</h3>
          {daySlots.length === 0 ? <p className="mt-2 rounded-md bg-lp-ivory p-3 text-sm text-slate-600">この日は空いている時間がございません。別の日をお選びください。</p> : null}
          <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4" role="radiogroup" aria-label="時間">
            {daySlots.map((s) => (
              <button key={s.at} type="button" role="radio" aria-checked={slot === s.at} disabled={!s.ok} onClick={() => setSlot(s.at)}
                className={cn("flex h-14 flex-col items-center justify-center rounded-lg border tabular transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  slot === s.at ? "border-lp-ink bg-lp-ink text-white ring-2 ring-lp-gold-line ring-offset-1" : "border-lp-gold-soft bg-white hover:border-lp-gold",
                  !s.ok && "cursor-not-allowed bg-slate-50 text-slate-400 hover:border-lp-gold-soft")}>
                <span className={cn("text-[15px] font-semibold", !s.ok && "line-through")}>{fmtTime(s.at)}</span>
                <span className={cn("text-[10px]", slot === s.at ? "text-lp-gold" : s.ok && s.left === 1 ? "text-rose-700" : "text-slate-500")}>
                  {!s.ok ? "満席" : s.left === 1 ? "残り1枠" : "受付中"}
                </span>
              </button>
            ))}
          </div>
        </>
      ) : null}
    </>
  );
}

/** お客様ご自身の Google カレンダーに予定を追加するリンク（30 分） */
function googleCalendarUrl(at: string, sender: string, meetUrl: string | null) {
  const f = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const s = new Date(at);
  const e = new Date(s.getTime() + 30 * 60_000);
  const q = new URLSearchParams({
    action: "TEMPLATE",
    text: `${sender}とのオンライン面談（Google Meet）`,
    dates: `${f(s)}/${f(e)}`,
    details: meetUrl ? `参加用のURL（Google Meet）：${meetUrl}` : "参加用のURL（Google Meet）は、ご案内と同じ宛先にお送りします。",
  });
  return `https://calendar.google.com/calendar/render?${q.toString()}`;
}

export function ScoutPage({ token, initialMode, view, slots }: { token: string; initialMode: "reply" | "stop"; view: View; slots: Promise<Day[]> }) {
  const router = useRouter();
  const name = view.lastName;
  const honor = name ? `${name}様` : "あなた";
  const booked0 = view.response === "call_wanted" && view.bookedSlot ? view.bookedSlot : null;
  const [mode, setMode] = useState(initialMode);
  const [done, setDone] = useState<Done>(booked0 ? "booked" : null);
  const [bookedAt, setBookedAt] = useState<string | null>(booked0);
  /** その予約で発行した Meet の URL（予約し直した直後は、新しい URL が届くまで出さない） */
  const meetUrl = bookedAt && view.bookedSlot && new Date(bookedAt).getTime() === new Date(view.bookedSlot).getTime() ? (view.meetUrl ?? null) : null;
  const [slot, setSlot] = useState<string | null>(null);
  const [timing, setTiming] = useState<Timing | null>((view.careerTiming as Timing | null) ?? null);
  const [note, setNote] = useState("");
  const [preferred, setPreferred] = useState<Preferred>("anytime");
  const [openAlt, setOpenAlt] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const opened = useRef(false);
  const no = useMemo(() => inviteNo(token), [token]);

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
      setError("申し訳ございません。その時間はちょうど埋まってしまいました。別の時間をお選びください。");
      setSlot(null);
      router.refresh();
    } else if (r.reason === "expired") setError("ご案内の受付期限を過ぎております。お手数ですが、下記の問い合わせ先までご連絡ください。");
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

  const card = "rounded-2xl border border-lp-gold-soft bg-white shadow-[0_12px_32px_-16px_rgb(12_23_51/0.35)]";

  return (
    <main className="min-h-dvh bg-lp-ivory text-lp-ink">
      {view.test ? (
        <p role="note" className="bg-amber-100 px-4 py-2 text-center text-xs font-medium text-amber-900" data-testid="lp-test-banner">
          テスト送信の確認用ページです（予約・反応は記録されません。お客様にはこの帯は表示されません）
        </p>
      ) : null}
      {/* 表紙（招待状） */}
      <section className="relative overflow-hidden bg-lp-ink text-white">
        <div className="pointer-events-none absolute inset-3 rounded-xl border border-lp-gold-line" aria-hidden />
        <div className="pointer-events-none absolute inset-[18px] rounded-lg border border-lp-gold-faint" aria-hidden />
        <div className="relative mx-auto max-w-xl px-8 pb-16 pt-9 text-center">
          <div className="flex items-center justify-between text-[11px] tracking-wider text-white/60">
            <span className="truncate">{view.senderName}</span>
            <span className="inline-flex shrink-0 items-center gap-1"><LockKeyhole className="size-3" aria-hidden />{honor}専用</span>
          </div>

          <div className="mx-auto mt-9 grid size-[72px] place-items-center rounded-full border border-lp-gold-line ring-4 ring-lp-gold-faint" aria-hidden>
            <div className="grid size-[60px] place-items-center rounded-full border border-lp-gold-line">
              <span className="font-mincho text-[22px] font-semibold text-lp-gold">招</span>
            </div>
          </div>

          <div className="mt-6"><Ornament dark>PRIVATE INVITATION</Ornament></div>
          <p className="mt-6 font-mincho text-sm tracking-[0.2em] text-white/75">特別なご招待</p>
          <h1 className="mt-3 font-mincho text-[38px] font-semibold leading-tight tracking-wide" data-testid="lp-name">
            {name ?? "あなた"}<span className="ml-2 text-2xl font-normal">様</span>
          </h1>
          <div className="mx-auto mt-5 h-px w-16 bg-lp-gold-line" aria-hidden />
          <p className="mt-5 font-mincho text-[15px] leading-loose text-white/85">
            本ご案内は、{honor}おひとりのために<br />ご用意したものです。
          </p>
          <dl className="mx-auto mt-8 grid max-w-xs grid-cols-2 divide-x divide-lp-gold-faint border-y border-lp-gold-faint py-3 text-center">
            <div><dt className="text-[10px] tracking-[0.2em] text-lp-gold">招待番号</dt><dd className="mt-1 font-mincho text-sm tabular tracking-wider">No. {no}</dd></div>
            <div><dt className="text-[10px] tracking-[0.2em] text-lp-gold">有効期限</dt><dd className="mt-1 font-mincho text-sm">{view.expiresAt ? `${fmtDeadline(view.expiresAt)}まで` : "—"}</dd></div>
          </dl>
        </div>
      </section>

      <div className="relative mx-auto -mt-8 max-w-xl space-y-5 px-4 pb-12">
        {mode === "stop" && !done ? (
          <section className={cn(card, "p-6")}>
            <h2 className="font-mincho text-lg font-semibold">配信の停止</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-600">今後、ご案内をお送りしないようにいたします。よろしければ下のボタンを押してください。</p>
            <button type="button" disabled={pending} onClick={() => send("opt_out")}
              className="mt-5 flex h-12 w-full items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white text-sm font-medium hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
              {pending ? <Loader2 className="size-4 animate-spin" /> : null} 配信を停止する
            </button>
            <button type="button" className="mt-3 w-full text-center text-xs text-slate-500 underline" onClick={() => setMode("reply")}>ご案内を見る</button>
          </section>
        ) : done && done !== "booked" ? (
          <section className={cn(card, "p-8 text-center")} role="status">
            <div className="mx-auto grid size-14 place-items-center rounded-full border border-lp-gold text-lp-gold"><Check className="size-6" aria-hidden /></div>
            <h2 className="mt-4 font-mincho text-xl font-semibold">{done === "call_wanted" ? "ありがとうございます" : done === "opt_out" ? "配信を停止しました" : "承知いたしました"}</h2>
            <p className="mt-3 text-sm leading-relaxed text-slate-600">
              {done === "call_wanted"
                ? `担当者より${preferred === "anytime" ? "" : `${PREFERRED_TIME_LABEL[preferred]}に`}お電話いたします。今しばらくお待ちください。`
                : "今後、このようなご案内はお送りいたしません。"}
            </p>
            {done === "call_wanted" ? <button type="button" className="mt-5 text-xs text-accent-blue underline" onClick={() => setDone(null)}>カレンダーで日時をご予約いただくこともできます</button> : null}
          </section>
        ) : (
          <>
            {done === "booked" && bookedAt ? (
              <section className={cn(card, "overflow-hidden text-center")} role="status" data-testid="lp-booked">
                <div className="bg-lp-ink px-6 py-4"><Ornament dark>RESERVED</Ornament></div>
                <div className="px-6 py-8">
                  <div className="mx-auto grid size-14 place-items-center rounded-full border border-lp-gold text-lp-gold"><CalendarCheck2 className="size-6" aria-hidden /></div>
                  <h2 className="mt-4 font-mincho text-xl font-semibold">ご予約を承りました</h2>
                  <p className="mt-4 font-mincho text-[26px] font-semibold tabular text-lp-ink">{fmtSlot(bookedAt)}</p>
                  <div className="mx-auto mt-4 h-px w-12 bg-lp-gold-line" aria-hidden />
                  <p className="mt-4 text-sm leading-relaxed text-slate-600">この時間に、専任の担当者がオンライン（Google Meet）でお話をうかがいます。<br />{meetUrl ? "参加用のURLは、このご案内と同じ宛先にもお送りしています。" : "参加用のURLを、このご案内と同じ宛先にお送りします（数分以内）。"}</p>
                  {meetUrl ? (
                    <a href={meetUrl} target="_blank" rel="noopener noreferrer" data-testid="lp-meet"
                      className="mx-auto mt-6 flex h-12 w-full max-w-xs items-center justify-center gap-2 rounded-lg border border-lp-gold-line bg-lp-ink text-sm font-semibold text-white hover:bg-lp-ink-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2">
                      <Video className="size-4 text-lp-gold" aria-hidden /> Google Meet に参加する
                    </a>
                  ) : null}
                  <a href={googleCalendarUrl(bookedAt, view.senderName, meetUrl)} target="_blank" rel="noopener noreferrer" data-testid="lp-add-calendar"
                    className="mx-auto mt-6 flex h-11 w-full max-w-xs items-center justify-center gap-2 rounded-lg border border-lp-gold bg-white text-sm font-medium text-lp-ink hover:bg-lp-ivory focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                    <CalendarCheck2 className="size-4" aria-hidden /> Googleカレンダーに追加
                  </a>
                  <button type="button" className="mt-5 text-xs text-accent-blue underline" onClick={() => setDone(null)}>日時を変更する</button>
                </div>
              </section>
            ) : null}

            {done !== "booked" ? (
              <>
                {/* 担当者からの手紙 */}
                <section className={cn(card, "p-2")}>
                  <div className="rounded-xl border border-lp-gold-soft bg-lp-ivory/60 px-5 py-7 sm:px-7">
                    <Ornament>MESSAGE</Ornament>
                    <div className="mt-5 space-y-4 font-mincho text-[15.5px] leading-[2] text-lp-ink">
                      <p>{honor}</p>
                      <p>以前は住まいのご相談でお問い合わせいただき、誠にありがとうございました。</p>
                      <p>このたび私どもは、お仕事・転職のご相談を専任の担当者がマンツーマンでお受けするサービスを始め、{honor}に個別にご案内を差し上げております。</p>
                      <p>これまでのご経験やお住まいの地域、ご希望の働き方を丁寧にうかがい、{honor}に合うお仕事をご一緒にお探しいたします。</p>
                    </div>
                    <p className="mt-6 text-right font-mincho text-sm text-slate-600">{view.senderName}<br />専任担当より</p>
                  </div>
                </section>

                {/* ご特典 */}
                <section className={cn(card, "px-5 py-7")}>
                  <Ornament>FOR YOU</Ornament>
                  <h2 className="mt-3 text-center font-mincho text-lg font-semibold">{honor}へのご案内内容</h2>
                  <ol className="mt-6 space-y-4">
                    {[
                      { t: "専任担当によるマンツーマンのご相談", s: "費用は一切かかりません" },
                      { t: "ご予約の時間にオンライン面談（30分ほど）", s: "Google Meet でスマホから参加できます。ご来社・書類のご用意は不要です" },
                      { t: "情報収集だけでも歓迎いたします", s: "無理におすすめすることはございません" },
                    ].map(({ t, s }, i) => (
                      <li key={t} className="flex items-start gap-4 border-b border-lp-gold-soft pb-4 last:border-0 last:pb-0">
                        <span className="font-mincho text-2xl leading-none text-lp-gold tabular">{String(i + 1).padStart(2, "0")}</span>
                        <span><span className="block text-[15px] font-semibold">{t}</span><span className="mt-0.5 block text-xs text-slate-500">{s}</span></span>
                      </li>
                    ))}
                  </ol>
                </section>
              </>
            ) : null}

            {view.expired ? (
              <section className={cn(card, "p-6")}>
                <h2 className="font-mincho text-lg font-semibold">ご案内の受付期限を過ぎました</h2>
                <p className="mt-2 text-sm text-slate-600">ご相談をご希望の場合は、お手数ですが {view.senderContact} までご連絡ください。</p>
              </section>
            ) : done !== "booked" ? (
              <section id="booking" className={cn(card, "overflow-hidden")} aria-labelledby="booking-title">
                <div className="bg-lp-ink px-6 py-6 text-center text-white">
                  <Ornament dark>RESERVATION</Ornament>
                  <h2 id="booking-title" className="mt-3 font-mincho text-lg font-semibold sm:text-xl">ご都合のよい日時をお選びください</h2>
                  <p className="mt-2 text-xs text-white/70">{honor}専用のご予約枠です。各時間、先着でお受けしています。</p>
                </div>

                <div className="p-5">
                  <Suspense fallback={<SlotsLoading />}>
                    <SlotPicker slots={slots} slot={slot} setSlot={setSlot} />
                  </Suspense>

                  <h3 className="mt-6 text-xs font-semibold tracking-wider text-lp-gold">3　よろしければお聞かせください（任意）</h3>
                  <p className="mt-3 text-sm">お仕事を変える時期のイメージ</p>
                  <div className="mt-2 flex flex-wrap gap-2" role="radiogroup" aria-label="お仕事を変える時期">
                    {(Object.entries(CAREER_TIMING_LABEL) as [Timing, string][]).map(([v, l]) => (
                      <button key={v} type="button" role="radio" aria-checked={timing === v} onClick={() => setTiming(timing === v ? null : v)}
                        className={cn("rounded-full border px-3.5 py-1.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          timing === v ? "border-lp-ink bg-lp-ink text-white" : "border-lp-gold-soft bg-white text-slate-700 hover:border-lp-gold")}>{l}</button>
                    ))}
                  </div>
                  <label htmlFor="lp-note" className="mt-5 block text-sm">気になること・ご希望</label>
                  <Textarea id="lp-note" className="mt-2 border-lp-gold-soft" rows={3} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder="例：土日休みの仕事を探している／今の年収を上げたい" />

                  {error ? <p role="alert" className="mt-4 rounded-md bg-rose-50 p-3 text-sm text-rose-700">{error}</p> : null}
                  <button type="button" disabled={!slot || pending} onClick={book} data-testid="lp-book"
                    className="mt-6 flex h-14 w-full items-center justify-center gap-2 rounded-xl border border-lp-gold-line bg-lp-ink font-mincho text-[16px] font-semibold tracking-wide text-white shadow-[0_8px_20px_-10px_rgb(12_23_51/0.7)] transition-colors hover:bg-lp-ink-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:border-transparent disabled:bg-slate-300 disabled:shadow-none">
                    {pending ? <Loader2 className="size-5 animate-spin" /> : <CalendarCheck2 className="size-5 text-lp-gold" />}
                    {slot ? `${fmtSlot(slot)} で予約する` : "日付と時間をお選びください"}
                  </button>
                  <p className="mt-3 flex items-center justify-center gap-1 text-center text-xs text-slate-500"><Clock className="size-3.5" aria-hidden />ご予約後、参加用のURL（Google Meet）をお送りします</p>
                </div>
              </section>
            ) : null}

            {!view.expired && done !== "booked" ? (
              <section className="rounded-2xl border border-lp-gold-soft bg-white/70 p-5">
                <button type="button" className="flex w-full items-center justify-between text-left text-sm font-semibold" aria-expanded={openAlt} onClick={() => setOpenAlt((v) => !v)}>
                  日時を決めずに相談したい
                  <span className="text-xs font-normal text-accent-blue">{openAlt ? "閉じる" : "開く"}</span>
                </button>
                {openAlt ? (
                  <div className="mt-3">
                    <fieldset className="space-y-2">
                      <legend className="text-sm text-slate-600">つながりやすい時間帯</legend>
                      {Object.entries(PREFERRED_TIME_LABEL).map(([v, l]) => (
                        <label key={v} className="flex cursor-pointer items-center gap-2 rounded-md border border-lp-gold-soft bg-white px-3 py-2.5 text-sm has-[:checked]:border-lp-ink">
                          <input type="radio" name="preferred" value={v} checked={preferred === v} onChange={() => setPreferred(v as Preferred)} />
                          {l}
                        </label>
                      ))}
                    </fieldset>
                    <button type="button" disabled={pending} onClick={() => send("call_wanted")} data-testid="reply-call"
                      className="mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-lg border border-lp-ink bg-white text-sm font-semibold text-lp-ink hover:bg-lp-ivory focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
                      {pending ? <Loader2 className="size-4 animate-spin" /> : <Phone className="size-4" />} 電話で話を聞きたい
                    </button>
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

        <footer className="border-t border-lp-gold-soft pt-5 text-[11px] leading-relaxed text-slate-500">
          送信者：{view.senderName}<br />住所：{view.senderAddress}<br />お問い合わせ：{view.senderContact}
        </footer>
      </div>
    </main>
  );
}
