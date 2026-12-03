"use client";
import { Suspense, use, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, CalendarCheck2, Check, Loader2, Phone, Video, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { PREFERRED_TIME_LABEL } from "@/lib/dm-email";
import { bookSlot, markOpened, submitReply } from "./actions";
import { lpFontVars } from "../fonts";

/**
 * スマホ専用の専用ページ（2026-12-03 社長指示 P2-DM-16）。
 * 3 秒で要点が伝わることを優先し、2〜3 画面に収める。申し込みボタンは画面下に固定。
 *  1 = 特別オファー型（白×深緑）、2 = 問いかけ型（黒×オレンジ）
 * 文言は社長の指示書のとおり。変えるときは COPY を直す。
 */
export type Day = { date: string; slots: { at: string; ok: boolean; left?: number }[] };
export type LpView = {
  test?: boolean; variant?: number; response: string | null; lastName: string | null; bookedSlot: string | null; meetUrl?: string | null;
  expiresAt: string | null; expired: boolean; senderName: string; senderContact: string; senderAddress: string;
};
export type LpVariant = 1 | 2;
type Preferred = "weekday_day" | "weekday_evening" | "weekend" | "anytime";
type Done = "booked" | "call_wanted" | "not_interested" | "opt_out" | null;

export const CTA_LABEL = "無料で年収の可能性を確認する";
const STATS = [
  { k: "年間面談", v: "約1,000", u: "名" },
  { k: "年収増加額 平均", v: "約150", u: "万円" },
] as const;
const NOTE = "※年収アップを保証するものではありません。";

/**
 * 色と書体（2 案それぞれ）。ページの CSS 変数に入れて使う。
 * 2026-12-03 社長指示「プロのデザイナーが作ったように・インパクト」で作り直し（色は指示書の指定から自由化）。
 *  ① 生成り色の紙×墨×朱（雑誌の表紙のような極太明朝の見出し）
 *  ② 黒×ライム（ポスターのような極太ゴシック＋縦長の数字）
 */
const THEME: Record<LpVariant, React.CSSProperties> = {
  1: { "--bg": "#f3f0e8", "--fg": "#141414", "--muted": "#5c5a54", "--accent": "#e2390f", "--accent-fg": "#ffffff", "--soft": "#e8e4d8", "--line": "#d5d0c2", "--sheet": "#faf8f3", "--head": "var(--font-lp-serif), 'Hiragino Mincho ProN', serif" } as React.CSSProperties,
  2: { "--bg": "#0c0c0b", "--fg": "#f4f4ef", "--muted": "#9d9d95", "--accent": "#d4ff3a", "--accent-fg": "#0c0c0b", "--soft": "#1a1a18", "--line": "#2b2b28", "--sheet": "#151513", "--head": "var(--font-lp-sans), 'Hiragino Sans', sans-serif" } as React.CSSProperties,
};
const WD = ["日", "月", "火", "水", "木", "金", "土"];
const jst = (iso: string) => {
  const d = new Date(new Date(iso).getTime() + 9 * 3600_000);
  return { m: d.getUTCMonth() + 1, d: d.getUTCDate(), w: WD[d.getUTCDay()], hh: String(d.getUTCHours()).padStart(2, "0"), mm: String(d.getUTCMinutes()).padStart(2, "0") };
};
const fmtSlot = (iso: string) => { const t = jst(iso); return `${t.m}月${t.d}日（${t.w}）${t.hh}:${t.mm}`; };
const fmtTime = (iso: string) => { const t = jst(iso); return `${t.hh}:${t.mm}`; };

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

const head = "[font-family:var(--head)]";
const num = "[font-family:var(--font-lp-num),var(--head)]";

/** 実績 2 つ（罫線で区切り、数字そのものを大きく見せる） */
function Stats({ v }: { v: LpVariant }) {
  return (
    <div>
      <dl className={cn("grid grid-cols-2 border-t-2 border-[color:var(--fg)]!", v === 2 && "border-[color:var(--accent)]!")}>
        {STATS.map((s, i) => (
          <div key={s.k} className={cn("min-w-0 pt-2.5", i === 0 ? "pr-3" : "border-l border-[color:var(--line)]! pl-3")}>
            <dt className="truncate text-[11px] font-semibold tracking-wide text-[var(--muted)]">{s.k}</dt>
            <dd className={cn("mt-1 whitespace-nowrap leading-none", v === 2 ? "text-[var(--accent)]" : "text-[var(--fg)]")}>
              <span className="mr-0.5 text-[13px] font-bold">{s.v.slice(0, 1)}</span>
              <span className={cn("tabular-nums tracking-tight", v === 1 ? cn(head, "text-[clamp(36px,11.2vw,48px)]") : cn(num, "text-[clamp(42px,13.4vw,58px)]"))}>{s.v.slice(1)}</span>
              <span className="ml-0.5 text-[13px] font-bold">{s.u}</span>
            </dd>
          </div>
        ))}
      </dl>
      <p className="mt-2 text-[10px] text-[var(--muted)]">{NOTE}</p>
    </div>
  );
}

/** 西島さんの紹介（2 行以内） */
function Staff({ v }: { v: LpVariant }) {
  if (v === 1) {
    return (
      <section className="border-t border-[color:var(--line)]! px-5 py-7" aria-labelledby="lp-staff">
        <h2 id="lp-staff" className="flex items-baseline gap-2">
          <span className="text-[12px] font-semibold text-[var(--muted)]">面談担当・</span>
          <span className={cn(head, "text-[34px] leading-none")}>西島</span>
        </h2>
        <p className="mt-3 text-[15px] font-bold leading-relaxed">20代で不動産会社の役員に昇格。</p>
        <p className="mt-0.5 text-[13px] leading-relaxed text-[var(--muted)]">男性中心の業界で培った経験から、あなたの強みを見つけます。</p>
      </section>
    );
  }
  return (
    <section className="border-t border-[color:var(--line)]! px-5 py-7" aria-labelledby="lp-staff">
      <p className="text-[11px] font-semibold tracking-[0.2em] text-[var(--accent)]">面談担当　西島</p>
      <h2 id="lp-staff" className={cn(head, "mt-2 whitespace-pre-line text-[clamp(24px,7.4vw,30px)] leading-[1.25]")}>{"あなたの可能性を、\n一緒に見つけます。"}</h2>
      <p className="mt-3 text-[13px] leading-relaxed text-[var(--muted)]">男性中心の不動産業界で役員を経験した西島が、強みと適性を直接確認します。</p>
    </section>
  );
}

/** 予約の日付と時間（担当者の予定で埋まっている時間はサーバー側で除いてある） */
function SlotPicker({ slots, slot, setSlot }: { slots: Promise<Day[]>; slot: string | null; setSlot: (s: string | null) => void }) {
  const days = use(slots);
  const firstDay = days.find((d) => d.slots.some((s) => s.ok))?.date ?? days[0]?.date ?? null;
  const [day, setDay] = useState<string | null>(firstDay);
  const daySlots = days.find((d) => d.date === day)?.slots ?? [];
  if (days.length === 0) return <p className="rounded-md bg-[var(--soft)] p-3 text-sm text-[var(--muted)]">ただいまご予約いただける日時がありません。下の「日時を決めずに相談したい」からお申し込みください。</p>;
  return (
    <>
      <p className="text-xs font-semibold text-[var(--muted)]">日付</p>
      <div className="-mx-5 mt-2 flex gap-2 overflow-x-auto px-5 pb-1" role="radiogroup" aria-label="日付">
        {days.map((d) => {
          const t = jst(`${d.date}T00:00:00+09:00`);
          const any = d.slots.some((s) => s.ok);
          const sel = d.date === day;
          return (
            <button key={d.date} type="button" role="radio" aria-checked={sel} disabled={!any}
              onClick={() => { setDay(d.date); setSlot(null); }}
              className={cn("flex w-14 shrink-0 flex-col items-center rounded-md border py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]",
                sel ? "border-[color:var(--accent)]! bg-[var(--accent)] text-[var(--accent-fg)]" : "border-[color:var(--line)]!",
                !any && "opacity-40")}>
              <span className="text-[10px]">{t.m}月</span>
              <span className="text-lg font-bold leading-6 tabular-nums">{t.d}</span>
              <span className="text-[11px]">{any ? t.w : "満席"}</span>
            </button>
          );
        })}
      </div>
      <p className="mt-4 text-xs font-semibold text-[var(--muted)]">時間</p>
      <div className="mt-2 grid grid-cols-3 gap-2" role="radiogroup" aria-label="時間">
        {daySlots.map((s) => (
          <button key={s.at} type="button" role="radio" aria-checked={slot === s.at} disabled={!s.ok} onClick={() => setSlot(s.at)}
            className={cn("h-12 rounded-md border text-[15px] font-semibold tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]",
              slot === s.at ? "border-[color:var(--accent)]! bg-[var(--accent)] text-[var(--accent-fg)]" : "border-[color:var(--line)]!",
              !s.ok && "line-through opacity-40")}>
            {fmtTime(s.at)}
          </button>
        ))}
      </div>
    </>
  );
}

const ctaClass = "flex h-[60px] w-full items-center justify-between gap-2 rounded-md bg-[var(--accent)] px-5 text-[clamp(15px,4.4vw,17px)] font-bold tracking-wide text-[var(--accent-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fg)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg)] disabled:opacity-50";

export function MobileLp({ variant, token, view, slots, initialMode = "reply", demo = false }: {
  variant: LpVariant; token: string; view: LpView; slots: Promise<Day[]>; initialMode?: "reply" | "stop"; demo?: boolean;
}) {
  const router = useRouter();
  const v = variant;
  const booked0 = view.response === "call_wanted" && view.bookedSlot ? view.bookedSlot : null;
  const [mode, setMode] = useState(initialMode);
  const [done, setDone] = useState<Done>(booked0 ? "booked" : null);
  const [bookedAt, setBookedAt] = useState<string | null>(booked0);
  const meetUrl = bookedAt && view.bookedSlot && new Date(bookedAt).getTime() === new Date(view.bookedSlot).getTime() ? (view.meetUrl ?? null) : null;
  const [sheet, setSheet] = useState(false);
  const [slot, setSlot] = useState<string | null>(null);
  const [alt, setAlt] = useState(false);
  const [preferred, setPreferred] = useState<Preferred>("anytime");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const opened = useRef(false);

  useEffect(() => {
    if (opened.current || demo) return;
    opened.current = true;
    void markOpened(token);
  }, [token, demo]);

  // シートを開いている間は後ろのページを動かさない
  useEffect(() => {
    if (!sheet) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setSheet(false); };
    window.addEventListener("keydown", onKey);
    return () => { document.body.style.overflow = prev; window.removeEventListener("keydown", onKey); };
  }, [sheet]);

  const finishBooked = (at: string) => {
    setBookedAt(at); setDone("booked"); setSlot(null); setSheet(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const book = () => start(async () => {
    if (!slot) return;
    setError(null);
    if (demo) return finishBooked(slot);
    const r = await bookSlot({ token, slot, timing: null, note: "" });
    if (r.ok) return finishBooked(r.slot);
    if (r.reason === "full") {
      setError("その時間はちょうど埋まってしまいました。別の時間をお選びください。");
      setSlot(null);
      router.refresh();
    } else if (r.reason === "expired") setError("受付期限を過ぎました。お手数ですが、下の問い合わせ先までご連絡ください。");
    else setError("うまく受け付けられませんでした。時間をおいてもう一度お試しください。");
  });

  const send = (response: "call_wanted" | "not_interested" | "opt_out") => start(async () => {
    setError(null);
    const r = demo ? { ok: true } : await submitReply({ token, response, preferred: response === "call_wanted" ? preferred : null });
    if (r.ok) { setDone(response); setBookedAt(null); setSheet(false); window.scrollTo({ top: 0 }); }
    else setError("うまく受け付けられませんでした。時間をおいてもう一度お試しください。");
  });

  const showCta = !view.expired && mode === "reply" && done !== "booked" && done !== "opt_out" && done !== "not_interested" && done !== "call_wanted";
  const honor = view.lastName ? `${view.lastName}様` : null;

  return (
    <main style={THEME[v]} className={cn(lpFontVars, "min-h-dvh w-full overflow-x-hidden bg-[var(--bg)] text-[var(--fg)] [overflow-wrap:anywhere] [word-break:auto-phrase]")} data-lp-variant={v}>
      <div className={cn("mx-auto w-full max-w-[480px]", showCta && "pb-[calc(96px+env(safe-area-inset-bottom))]")}>
        {view.test || demo ? (
          <p role="note" className="bg-amber-100 px-4 py-1.5 text-center text-[11px] font-medium text-amber-900" data-testid="lp-test-banner">
            {demo ? "見本ページです（予約・反応は記録されません）" : "テスト送信の確認用ページです（予約・反応は記録されません）"}
          </p>
        ) : null}
        <div className="mx-5 flex items-center justify-between gap-2 border-b border-[color:var(--line)]! py-2.5 text-[11px] font-semibold tracking-wide text-[var(--muted)]">
          <span className="truncate">{view.senderName}</span>
          <span className="shrink-0 text-[var(--fg)]" data-testid="lp-name">{honor ? `${honor}専用` : "あなた専用"}</span>
        </div>

        {mode === "stop" && !done ? (
          <section className="px-5 py-10">
            <h1 className={cn(head, "text-[26px]")}>配信の停止</h1>
            <p className="mt-2 text-sm text-[var(--muted)]">今後、ご案内をお送りしないようにします。</p>
            <button type="button" disabled={pending} onClick={() => send("opt_out")} className="mt-6 flex h-14 w-full items-center justify-center gap-2 rounded-md border-2 border-[color:var(--fg)]! font-bold disabled:opacity-50">
              {pending ? <Loader2 className="size-4 animate-spin" /> : null} 配信を停止する
            </button>
            <button type="button" className="mt-4 w-full text-center text-xs text-[var(--muted)] underline" onClick={() => setMode("reply")}>ご案内を見る</button>
          </section>
        ) : done && done !== "booked" ? (
          <section className="px-5 py-14" role="status">
            <Check className="size-10 text-[var(--accent)]" strokeWidth={3} aria-hidden />
            <h1 className={cn(head, "mt-4 text-[clamp(28px,8.6vw,36px)] leading-tight")}>{done === "call_wanted" ? "ありがとうございます" : done === "opt_out" ? "配信を停止しました" : "承知しました"}</h1>
            <p className="mt-3 text-sm leading-relaxed text-[var(--muted)]">
              {done === "call_wanted" ? `担当の西島から${preferred === "anytime" ? "" : `${PREFERRED_TIME_LABEL[preferred]}に`}お電話します。` : "今後、このようなご案内はお送りしません。"}
            </p>
            {done === "call_wanted" ? <button type="button" className="mt-6 text-xs underline" onClick={() => { setDone(null); setSheet(true); }}>日時を決めて予約することもできます</button> : null}
          </section>
        ) : done === "booked" && bookedAt ? (
          <section className="px-5 py-10" role="status" data-testid="lp-booked">
            <p className="text-[12px] font-semibold tracking-[0.2em] text-[var(--accent)]">ご予約を承りました</p>
            <h1 className={cn(head, "mt-3 text-[clamp(30px,9.6vw,40px)] leading-[1.15] tabular-nums")}>
              {jst(bookedAt).m}月{jst(bookedAt).d}日（{jst(bookedAt).w}）<br />{fmtTime(bookedAt)}〜
            </h1>
            <p className="mt-4 border-t border-[color:var(--line)]! pt-4 text-[13px] leading-relaxed text-[var(--muted)]">西島がオンライン（Google Meet）でお話しします。<br />{meetUrl ? "参加用のURLは、メッセージでもお送りしています。" : "参加用のURLを、メッセージでお送りします（数分以内）。"}</p>
            {meetUrl ? (
              <a href={meetUrl} target="_blank" rel="noopener noreferrer" data-testid="lp-meet" className={cn(ctaClass, "mt-6")}>
                Google Meet に参加する<Video className="size-5" aria-hidden />
              </a>
            ) : null}
            <a href={googleCalendarUrl(bookedAt, view.senderName, meetUrl)} target="_blank" rel="noopener noreferrer" data-testid="lp-add-calendar"
              className="mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-md border-2 border-[color:var(--fg)]! text-sm font-bold">
              <CalendarCheck2 className="size-4" aria-hidden /> Googleカレンダーに追加
            </a>
            <button type="button" className="mt-5 text-xs underline" onClick={() => { setDone(null); setSheet(true); }}>日時を変更する</button>
          </section>
        ) : v === 1 ? (
          <>
            {/* LP① 特別オファー型：ファーストビュー（見出し・実績・CTA が 1 画面に入る） */}
            <section className="px-5 pb-7 pt-5" aria-labelledby="lp-title">
              <p className="flex items-center gap-2 text-[12px] font-bold text-[var(--accent)]">
                <span className="h-0.5 w-6 bg-[var(--accent)]" aria-hidden />住宅購入のご相談をいただいた方へ
              </p>
              <h1 id="lp-title" className={cn(head, "mt-4 text-[clamp(24px,7.4vw,31px)] leading-[1.3] tracking-tight")}>
                あなたの経歴、<br />年収は<br />
                <span className="block py-1 text-[clamp(50px,16vw,68px)] leading-[1.05] tracking-[-0.04em] text-[var(--accent)]">まだ上がる</span>
                かもしれません。
              </h1>
              <p className="mt-3 text-[14px] font-medium leading-relaxed">今の経験から、次に目指せる仕事と年収を無料でお伝えします。</p>
              <div className="mt-5"><Stats v={v} /></div>
            </section>
            <Staff v={v} />
            <section className="bg-[var(--fg)] px-5 pb-8 pt-9 text-[var(--bg)]">
              <h2 className={cn(head, "text-[clamp(26px,8vw,34px)] leading-[1.3]")}>年収を上げたい方だけ、<br />お申し込みください。</h2>
              <button type="button" onClick={() => setSheet(true)} className={cn(ctaClass, "mt-6 focus-visible:ring-[var(--bg)] focus-visible:ring-offset-[var(--fg)]")}>
                {CTA_LABEL}<ArrowRight className="size-5 shrink-0" aria-hidden />
              </button>
            </section>
          </>
        ) : (
          <>
            {/* LP② 問いかけ型：大きな「？」を背景に、問いの見出しを最大の大きさで */}
            <section className="relative px-5 pb-7 pt-6" aria-labelledby="lp-title">
              <span aria-hidden className={cn(num, "pointer-events-none absolute -right-4 -top-6 select-none text-[clamp(240px,78vw,330px)] leading-none text-transparent [-webkit-text-stroke:1.5px_var(--accent)] opacity-40")}>?</span>
              <h1 id="lp-title" className={cn(head, "relative text-[clamp(32px,min(10.4vw,6.4dvh),46px)] leading-[1.18] tracking-tight")}>
                今の仕事が<br />好きですか？<br />
                <span className="block py-1 text-[clamp(15px,4.6vw,19px)] leading-normal text-[var(--muted)]">それとも、</span>
                <span className="text-[var(--accent)]">慣れているだけ</span><br />ですか？
              </h1>
              <p className="relative mt-4 text-[14px] font-medium leading-relaxed text-[var(--muted)]">家を買う前に、今の収入を変えられる可能性を確認しませんか？</p>
              <div className="relative mt-5"><Stats v={v} /></div>
            </section>
            <p className={cn(head, "bg-[var(--accent)] px-5 py-5 text-[clamp(21px,6.6vw,28px)] leading-[1.3] text-[var(--accent-fg)]")}>面白い仕事は、<br />年収アップの先にある。</p>
            <Staff v={v} />
            <section className="border-t border-[color:var(--line)]! px-5 pb-8 pt-9">
              <h2 className={cn(head, "text-[clamp(26px,8vw,34px)] leading-[1.3]")}>今のままでいいのか。<br /><span className="text-[var(--accent)]">一度だけ、<br />確認してください。</span></h2>
              <button type="button" onClick={() => setSheet(true)} className={cn(ctaClass, "mt-6")}>
                {CTA_LABEL}<ArrowRight className="size-5 shrink-0" aria-hidden />
              </button>
            </section>
          </>
        )}

        {view.expired && !done ? (
          <section className="mx-5 mb-6 rounded-md bg-[var(--soft)] p-4 text-sm">
            <p className="font-semibold">受付期限を過ぎました</p>
            <p className="mt-1 text-[var(--muted)]">ご相談をご希望の場合は {view.senderContact} までご連絡ください。</p>
          </section>
        ) : null}

        <footer className="px-5 pb-6 pt-6 text-[10px] leading-relaxed text-[var(--muted)]">
          {mode === "reply" && done !== "opt_out" ? (
            <div className="mb-3 flex gap-5 text-[11px]">
              {done !== "not_interested" ? <button type="button" className="underline" disabled={pending} onClick={() => send("not_interested")}>今は必要ない</button> : null}
              <button type="button" className="underline" onClick={() => { setMode("stop"); setDone(null); window.scrollTo({ top: 0 }); }}>配信停止</button>
            </div>
          ) : null}
          送信者：{view.senderName}／住所：{view.senderAddress}／お問い合わせ：{view.senderContact}
        </footer>
      </div>

      {/* 画面下に固定した申し込みボタン（いつでも押せる） */}
      {showCta && !sheet ? (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-[color:var(--line)]! bg-[var(--bg)] px-4 pb-[calc(10px+env(safe-area-inset-bottom))] pt-2.5">
          <div className="mx-auto max-w-[480px]">
            <button type="button" onClick={() => setSheet(true)} className={ctaClass} data-testid="lp-cta">
              {CTA_LABEL}<ArrowRight className="size-5 shrink-0" aria-hidden />
            </button>
          </div>
        </div>
      ) : null}

      {/* 申し込み（日時の予約）：下から出るシート */}
      {sheet ? (
        <div className="fixed inset-0 z-40 flex items-end bg-black/50" onClick={(e) => { if (e.target === e.currentTarget) setSheet(false); }}>
          <div role="dialog" aria-modal="true" aria-labelledby="lp-sheet-title" className="mx-auto flex max-h-[92dvh] w-full max-w-[480px] flex-col rounded-t-xl bg-[var(--sheet)] text-[var(--fg)]">
            <div className="flex items-start justify-between gap-3 px-5 pb-2 pt-4">
              <div className="min-w-0">
                <h2 id="lp-sheet-title" className={cn(head, "text-[20px]")}>面談の日時を選ぶ</h2>
                <p className="mt-0.5 text-[12px] text-[var(--muted)]">無料・オンライン（スマホで参加）・30分ほど</p>
              </div>
              <button type="button" onClick={() => setSheet(false)} className="grid size-9 shrink-0 place-items-center rounded-full bg-[var(--soft)]" aria-label="閉じる"><X className="size-4" /></button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-5 pb-3">
              <Suspense fallback={<p role="status" className="flex items-center gap-2 rounded-md bg-[var(--soft)] p-3 text-sm text-[var(--muted)]" data-testid="lp-slots-loading"><Loader2 className="size-4 animate-spin" aria-hidden />空いている日時を確認しています…</p>}>
                <SlotPicker slots={slots} slot={slot} setSlot={setSlot} />
              </Suspense>
              <div className="mt-5 rounded-md border border-[color:var(--line)]! p-3">
                <button type="button" className="flex w-full items-center justify-between text-left text-[13px] font-semibold" aria-expanded={alt} onClick={() => setAlt((x) => !x)}>
                  日時を決めずに相談したい<span className="text-[11px] font-normal text-[var(--muted)]">{alt ? "閉じる" : "開く"}</span>
                </button>
                {alt ? (
                  <div className="mt-3">
                    <fieldset className="grid grid-cols-2 gap-2">
                      <legend className="mb-2 text-[12px] text-[var(--muted)]">つながりやすい時間帯</legend>
                      {Object.entries(PREFERRED_TIME_LABEL).map(([val, l]) => (
                        <label key={val} className="flex cursor-pointer items-center gap-2 rounded-md border border-[color:var(--line)]! px-2.5 py-2 text-[12px] has-[:checked]:border-[color:var(--accent)]!">
                          <input type="radio" name="preferred" value={val} checked={preferred === val} onChange={() => setPreferred(val as Preferred)} className="accent-[var(--accent)]" />
                          {l}
                        </label>
                      ))}
                    </fieldset>
                    <button type="button" disabled={pending} onClick={() => send("call_wanted")} data-testid="reply-call"
                      className="mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-md border border-[color:var(--accent)]! text-sm font-semibold disabled:opacity-50">
                      {pending ? <Loader2 className="size-4 animate-spin" /> : <Phone className="size-4" />} 電話で話を聞きたい
                    </button>
                  </div>
                ) : null}
              </div>
            </div>
            <div className="border-t border-[color:var(--line)]! px-5 pb-[calc(12px+env(safe-area-inset-bottom))] pt-3">
              {error ? <p role="alert" className="mb-2 rounded-md bg-rose-50 p-2.5 text-[13px] text-rose-700">{error}</p> : null}
              <button type="button" disabled={!slot || pending} onClick={book} data-testid="lp-book" className={cn(ctaClass, "justify-center")}>
                {pending ? <Loader2 className="size-5 animate-spin" /> : <CalendarCheck2 className="size-5" />}
                {slot ? `${fmtSlot(slot)}で予約する` : "日付と時間を選んでください"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </main>
  );
}
