"use client";
import { Suspense, use, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, ArrowUpRight, CalendarCheck2, Check, Loader2, Phone, Video, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { PREFERRED_TIME_LABEL } from "@/lib/dm-email";
import { bookSlot, markOpened, submitReply } from "./actions";
import { preload } from "react-dom";
import "./lp-motion.css";
import { AdvisorLp, ADVISOR_CTA, FirstSlotLabel, LP3_PALETTE } from "./lp-advisor";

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
export type LpVariant = 1 | 2 | 3;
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
  1: { "--bg": "#f3f0e8", "--fg": "#141414", "--muted": "#5c5a54", "--accent": "#e2390f", "--accent-fg": "#ffffff", "--soft": "#e8e4d8", "--line": "#d5d0c2", "--sheet": "#faf8f3", "--head": "'LP Serif', 'Hiragino Mincho ProN', 'Yu Mincho', serif" } as React.CSSProperties,
  // ③ 西島のイラスト入り（2026-12-11）：紺×生成り×砂色。社長「派手すぎず、落ち着きと安心感のある色」
  3: { "--bg": "#faf5ec", "--fg": "#121212", "--muted": "#5a5a5a", "--accent": "#24508f", "--accent-fg": "#ffffff", "--soft": "#f1ece2", "--line": "#e4ddd0", "--sheet": "#ffffff", "--hot": "#c9805e", "--hot2": "#ecd3a3", "--blue": "#1b3358", "--navy2": "#132745", "--calm": "#eef1f5", "--ink": "#121212", "--ink-07": "rgb(18 18 18 / 0.07)", "--ink-10": "rgb(18 18 18 / 0.1)", "--ink-15": "rgb(18 18 18 / 0.15)", "--ink-20": "rgb(18 18 18 / 0.2)", "--ink-25": "rgb(18 18 18 / 0.25)", "--mute": "#5f5f5f", "--body": "#333333", "--paper": "#faf5ec", "--note": "#fff3c4", "--tint": "#eef4ff", "--ok": "#1f8a4c", "--white": "#ffffff", "--white-06": "rgb(255 255 255 / 0.06)", "--white-25": "rgb(255 255 255 / 0.25)", "--white-50": "rgb(255 255 255 / 0.5)", "--white-65": "rgb(255 255 255 / 0.68)", "--white-75": "rgb(255 255 255 / 0.78)", "--white-85": "rgb(255 255 255 / 0.88)", "--shade-1": "rgb(0 0 0 / 0.18)", "--shade-2": "rgb(19 39 69 / 0.28)", "--shade-3": "rgb(80 60 0 / 0.5)", "--tape": "rgb(255 214 120 / 0.72)", "--dot": "rgb(255 255 255 / 0.9)", "--head": "'Hiragino Sans', 'Noto Sans JP', 'Yu Gothic', sans-serif" , ...LP3_PALETTE} as React.CSSProperties,
  2: { "--bg": "#0c0c0b", "--fg": "#f4f4ef", "--muted": "#9d9d95", "--accent": "#d4ff3a", "--accent-fg": "#0c0c0b", "--soft": "#1a1a18", "--line": "#2b2b28", "--sheet": "#151513", "--head": "'LP Sans', 'Hiragino Sans', 'Noto Sans JP', sans-serif" } as React.CSSProperties,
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
const num = "[font-family:'LP_Num',var(--head)]";

const iv = (i: number, d?: string) => ({ "--i": i, ...(d ? { "--d": d } : {}) }) as React.CSSProperties;
const reduced = () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** 見える位置に来たら 0 から数え上げる。最初の描画と JS なしでは最終の数字を出す（幅は最終の数字で確保） */
function CountUp({ value }: { value: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || reduced()) return;
    const target = Number(value.replace(/,/g, ""));
    let raf = 0;
    el.textContent = "0";
    const io = new IntersectionObserver(([e]) => {
      if (!e?.isIntersecting) return;
      io.disconnect();
      const t0 = performance.now();
      const tick = (t: number) => {
        const p = Math.min(1, (t - t0) / 1500);
        el.textContent = Math.round(target * (1 - Math.pow(1 - p, 4))).toLocaleString("ja-JP");
        if (p < 1) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    }, { threshold: 0.3 });
    io.observe(el);
    return () => { io.disconnect(); cancelAnimationFrame(raf); el.textContent = value; };
  }, [value]);
  return (
    <span className="inline-grid">
      <span className="invisible col-start-1 row-start-1" aria-hidden>{value}</span>
      <span ref={ref} className="col-start-1 row-start-1">{value}</span>
    </span>
  );
}

/** 横に流れる帯（飾り。読み上げは隣の sr-only で 1 回だけ） */
function Marquee({ items, className, speed = "22s" }: { items: React.ReactNode[]; className?: string; speed?: string }) {
  const row = (k: string) => (
    <div className="flex shrink-0 items-center" key={k}>
      {[0, 1, 2].flatMap((r) => items.map((t, i) => <span key={`${r}-${i}`} className="flex shrink-0 items-center px-3">{t}</span>))}
    </div>
  );
  return (
    <div aria-hidden className={cn("overflow-hidden whitespace-nowrap", className)}>
      <div className="lp-marquee" style={{ "--speed": speed } as React.CSSProperties}>{row("a")}{row("b")}</div>
    </div>
  );
}

/** 回る円形のバッジ（文字が円に沿って回る） */
function Badge({ text, center, className, ring }: { text: string; center: React.ReactNode; className?: string; ring: string }) {
  return (
    <span aria-hidden className={cn("lp-badge-in pointer-events-none absolute grid place-items-center rounded-full", className)}>
      <svg viewBox="0 0 100 100" className="lp-spin absolute inset-0 size-full">
        <defs><path id={`lp-c-${ring}`} d="M50,50 m-37,0 a37,37 0 1,1 74,0 a37,37 0 1,1 -74,0" /></defs>
        <text fontSize="11" fontWeight={700} fill="currentColor"><textPath href={`#lp-c-${ring}`} textLength="226" lengthAdjust="spacing">{text}</textPath></text>
      </svg>
      <span className="relative block text-center text-[12px] leading-[1.1] [&>*]:block [&>*]:leading-[1.1]">{center}</span>
    </span>
  );
}

/** スロットのように回って止まる数字（LP②）。読み上げは sr-only の数字 */
function Reels({ value }: { value: string }) {
  let c = 0;
  return (
    <>
      <span className="sr-only">{value}</span>
      <span aria-hidden>
        {[...value].map((ch, i) => {
          if (!/\d/.test(ch)) return <span key={i}>{ch}</span>;
          const col = c++;
          return (
            <span key={i} className="lp-reel">
              <span className="invisible">{ch}</span>
              <span style={{ "--n": 10 + Number(ch), "--c": col } as React.CSSProperties}>
                {Array.from({ length: 20 }, (_, k) => <span key={k}>{k % 10}</span>)}
              </span>
            </span>
          );
        })}
      </span>
    </>
  );
}

/** 交差する 2 本の帯 */
function Tapes({ a, b, aClass, bClass }: { a: React.ReactNode[]; b: React.ReactNode[]; aClass: string; bClass: string }) {
  return (
    <div data-anim className="lp-tapes" aria-hidden>
      <div className="lp-tape top-[16px] -rotate-[5deg]"><Marquee speed="18s" className={aClass} items={a} /></div>
      <div className="lp-tape top-[78px] rotate-[4deg]"><Marquee speed="24s" className={cn("[&_.lp-marquee]:[animation-direction:reverse]", bClass)} items={b} /></div>
    </div>
  );
}

/** 実績 2 つ（罫線で区切り、数字そのものを大きく見せる） */
function Stats({ v }: { v: LpVariant }) {
  return (
    <div className="lp-reveal" style={iv(0, "250ms")}>
      <dl className={cn("grid grid-cols-2 border-t-2 border-[color:var(--fg)]!", v === 2 && "border-[color:var(--accent)]!")}>
        {STATS.map((s, i) => (
          <div key={s.k} className={cn("min-w-0 pt-2.5", i === 0 ? "pr-3" : "border-l border-[color:var(--line)]! pl-3")}>
            <dt className="truncate text-[11px] font-semibold tracking-wide text-[var(--muted)]">{s.k}</dt>
            <dd className={cn("mt-1 whitespace-nowrap leading-none", v === 2 ? "text-[var(--accent)]" : "text-[var(--fg)]")}>
              <span className="mr-0.5 text-[13px] font-bold">{s.v.slice(0, 1)}</span>
              <span className={cn("tabular-nums tracking-tight", v === 1 ? cn(head, "text-[clamp(38px,12vw,52px)]") : cn(num, "text-[clamp(46px,15vw,64px)]"))}>{v === 1 ? <CountUp value={s.v.slice(1)} /> : <Reels value={s.v.slice(1)} />}</span>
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
      <section className="lp-reveal relative grid grid-cols-[auto_1fr] items-start gap-5 px-5 pb-10 pt-4" aria-labelledby="lp-staff">
        <h2 id="lp-staff" aria-label="面談担当・西島" className="lp-wipe flex flex-row-reverse items-start gap-2">
          <span aria-hidden className="flex flex-col items-center gap-[3px] pt-1 text-[12px] font-bold leading-none text-[var(--accent)]">{[..."面談担当・"].map((c, i) => <span key={i}>{c}</span>)}</span>
          <span className={cn(head, "block text-[clamp(64px,20vw,84px)] leading-none [inline-size:max-content] [writing-mode:vertical-rl]")}>西島</span>
        </h2>
        <div className="min-w-0 border-l-2 border-[color:var(--fg)]! pl-4 pt-1">
          <p className={cn(head, "text-[clamp(20px,6vw,24px)] leading-[1.35]")}>20代で<br />不動産会社の<br /><span className="lp-mark text-[var(--accent-fg)]">役員に昇格。</span></p>
          <p className="mt-3 text-[13px] leading-relaxed text-[var(--muted)]">男性中心の業界で培った経験から、あなたの強みを見つけます。</p>
        </div>
      </section>
    );
  }
  return (
    <section className="lp-reveal border-t border-[color:var(--line)]! px-5 py-9" aria-labelledby="lp-staff">
      <p className="text-[11px] font-semibold tracking-[0.2em] text-[var(--accent)]">面談担当　西島</p>
      <h2 id="lp-staff" className={cn(head, "mt-3 text-[clamp(28px,8.6vw,36px)] leading-[1.25]")}>あなたの<span className="lp-mark px-0.5 text-[var(--accent-fg)]">可能性</span>を、<br />一緒に見つけます。</h2>
      <p className="mt-4 text-[13px] leading-relaxed text-[var(--muted)]">男性中心の不動産業界で役員を経験した西島が、強みと適性を直接確認します。</p>
    </section>
  );
}

/** 予約の日付と時間（担当者の予定で埋まっている時間はサーバー側で除いてある） */
function SlotPicker({ slots, slot, setSlot }: { slots: Promise<Day[]>; slot: string | null; setSlot: (s: string | null) => void }) {
  const days = use(slots);
  const firstDay = days.find((d) => d.slots.some((s) => s.ok))?.date ?? days[0]?.date ?? null;
  // 先に選んだ時間（ページ内の「いちばん早い空き」から来たとき）があれば、その日を開く
  const pickedDay = slot ? days.find((d) => d.slots.some((s) => s.at === slot))?.date ?? null : null;
  const [day, setDay] = useState<string | null>(pickedDay ?? firstDay);
  const daySlots = days.find((d) => d.date === day)?.slots ?? [];
  if (days.length === 0) return <p className="rounded-md bg-[var(--soft)] p-3 text-sm text-[var(--muted)]">ただいまご予約いただける日時がありません。下の「日時を決めずに相談したい」からお申し込みください。</p>;
  return (
    <>
      <p className="text-xs font-semibold text-[var(--muted)]">日付</p>
      <div className="-mx-5 mt-2 flex gap-1.5 overflow-x-auto px-5 pb-1" role="radiogroup" aria-label="日付">
        {days.map((d) => {
          const t = jst(`${d.date}T00:00:00+09:00`);
          const any = d.slots.some((s) => s.ok);
          const sel = d.date === day;
          return (
            <button key={d.date} type="button" role="radio" aria-checked={sel} disabled={!any}
              onClick={() => { setDay(d.date); setSlot(null); }}
              className={cn("flex min-w-[50px] flex-1 shrink-0 flex-col items-center rounded-md border py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]",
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

const ctaClass = "flex h-[60px] w-full items-center justify-between gap-2 whitespace-nowrap rounded-md bg-[var(--accent)] px-[clamp(14px,4.6vw,20px)] text-[clamp(14.5px,4.4vw,17px)] font-bold text-[var(--accent-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--fg)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--bg)] disabled:opacity-50";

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
  // 見出しの書体（約 30KB）を最初に読み込む。LP① は明朝だけ、LP② はゴシックと数字だけ
  if (v === 1) preload("/lp/lp-serif.v1.woff2", { as: "font", type: "font/woff2", crossOrigin: "anonymous" });
  else if (v === 3) preload("/lp/nishijima.v1.webp", { as: "image", fetchPriority: "high" });
  else { preload("/lp/lp-sans.v1.woff2", { as: "font", type: "font/woff2", crossOrigin: "anonymous" }); preload("/lp/lp-num.v1.woff2", { as: "font", type: "font/woff2", crossOrigin: "anonymous" }); }
  const mainRef = useRef<HTMLElement>(null);

  // スクロールで見えた要素を順に出す（動きを減らす設定の端末では何もしない）
  useEffect(() => {
    const root = mainRef.current;
    if (!root || reduced()) return;
    root.classList.add("lp-motion");
    const io = new IntersectionObserver((es) => {
      for (const e of es) if (e.isIntersecting) { e.target.classList.add("is-in"); io.unobserve(e.target); }
    }, { rootMargin: "0px 0px -6% 0px" });
    root.querySelectorAll(".lp-reveal:not(.is-in)").forEach((el) => io.observe(el));
    // 画面の外にある動き（帯・バッジ・跳ねる文字など）は止めて、スマホの負荷を減らす
    const pause = new IntersectionObserver((es) => {
      for (const e of es) e.target.classList.toggle("lp-off", !e.isIntersecting);
    });
    root.querySelectorAll("[data-anim]").forEach((el) => pause.observe(el));
    return () => { io.disconnect(); pause.disconnect(); };
  }, [v, done, mode]);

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
    <main ref={mainRef} style={THEME[v]} className={cn(v === 1 ? "lp-grain-dark" : v === 2 ? "lp-grain-light" : null, "min-h-dvh w-full overflow-x-hidden bg-[var(--bg)] text-[var(--fg)] [overflow-wrap:anywhere] [word-break:auto-phrase]")} data-lp-variant={v}>
      <div aria-hidden className="lp-progress fixed inset-x-0 top-0 z-50 h-[3px] bg-[var(--accent)]" />
      <div className={cn("mx-auto w-full max-w-[480px]", showCta && "pb-[calc(96px+env(safe-area-inset-bottom))]")}>
        {view.test || demo ? (
          <p role="note" className="bg-amber-100 px-4 py-1.5 text-center text-[11px] font-medium text-amber-900" data-testid="lp-test-banner">
            {demo ? "見本ページです（予約・反応は記録されません）" : "テスト送信の確認用ページです（予約・反応は記録されません）"}
          </p>
        ) : null}
        {v === 3 && mode === "reply" && !done ? null : <div className="mx-5 flex items-center justify-between gap-2 border-b border-[color:var(--line)]! py-2.5 text-[11px] font-semibold tracking-wide text-[var(--muted)]">
          <span className="truncate">{view.senderName}</span>
          <span className="shrink-0 text-[var(--fg)]" data-testid="lp-name">{honor ? `${honor}専用` : "あなた専用"}</span>
        </div>}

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
            <Check className="lp-bounce size-10 text-[var(--accent)]" strokeWidth={3} aria-hidden />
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
        ) : v === 3 ? (
          <AdvisorLp honor={honor} senderName={view.senderName} slots={slots} onCta={() => setSheet(true)} onPick={(at) => { setSlot(at); setError(null); setSheet(true); }} />
        ) : v === 1 ? (
          <>
            {/* LP① 特別オファー型：方眼紙に右上がりの線、回るバッジ、跳ね続ける「まだ上がる」 */}
            <section data-anim className="relative px-5 pb-7 pt-5" aria-labelledby="lp-title">
              <div aria-hidden className="lp-gridpaper pointer-events-none absolute inset-0" />
              <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-x-0 top-[22%] h-[36%] w-full overflow-visible opacity-[0.22]">
                <polyline className="lp-draw" pathLength={1} points="0,96 14,84 26,90 42,62 56,70 72,38 86,44 100,6" fill="none" stroke="var(--accent)" strokeWidth={3} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
              </svg>
              
              <p className="lp-line relative text-[12px] font-bold text-[var(--accent)]">
                <span className="flex! items-center gap-2" style={iv(0)}><span className="h-0.5 w-6 bg-[var(--accent)]" aria-hidden />住宅購入のご相談をいただいた方へ</span>
              </p>
              <h1 id="lp-title" aria-label="あなたの経歴、年収はまだ上がるかもしれません。" className={cn(head, "relative mt-4 text-[clamp(24px,7.4vw,31px)] leading-[1.3] tracking-tight")}>
                <span className="relative block">
                  <span className="lp-line"><span style={iv(1)}>あなたの経歴、</span></span>
                  <span className="lp-line"><span style={iv(2)}>年収は</span></span>
                  <Badge ring="1" text="無料キャリア面談・オンライン・30分・" center={<span className={cn(head, "text-[clamp(17px,5.4vw,22px)]")}>無料</span>}
                className="-top-1.5 bottom-1.5 right-0 my-auto size-[clamp(58px,17vw,72px)] rotate-12 bg-[var(--fg)] text-[var(--bg)] shadow-[4px_4px_0_var(--accent)]" />
                </span>
                <span className="relative block w-max py-1 text-[clamp(50px,16vw,68px)] leading-[1.05] tracking-[-0.04em] text-[var(--accent)]">
                  {[..."まだ上がる"].map((c, i) => <span key={i} className="lp-char lp-hop" style={iv(i)}>{c}</span>)}
                  <span aria-hidden className="lp-underline absolute inset-x-0 bottom-0 h-[5px] bg-[var(--fg)]" style={iv(0, "1050ms")} />
                </span>
                <span className="lp-line"><span style={iv(4)}>かもしれません。</span></span>
              </h1>
              <p className="lp-line relative mt-3 text-[14px] font-medium leading-relaxed"><span style={iv(5)}>今の経験から、次に目指せる仕事と年収を無料でお伝えします。</span></p>
              <div className="relative mt-5"><Stats v={v} /></div>
            </section>
            <Tapes
              a={["まだ上がる", <ArrowUpRight key="a" className="size-7" strokeWidth={2.5} />]}
              b={["年間面談 約1,000名", "✳", "年収増加額 平均 約150万円", "✳"]}
              aClass={cn(head, "relative z-[1] bg-[var(--accent)] py-3 text-[26px] leading-none text-[var(--accent-fg)]")}
              bClass="bg-[var(--fg)] py-2.5 text-[15px] font-bold leading-none text-[var(--bg)]" />
            <Staff v={v} />
            <section data-anim className="relative overflow-hidden bg-[var(--fg)] px-5 pb-9 pt-24 text-[var(--bg)]">
              <svg aria-hidden viewBox="0 0 100 100" preserveAspectRatio="none" className="pointer-events-none absolute inset-x-0 top-6 h-[56px] w-full overflow-visible opacity-70">
                <polyline className="lp-draw" pathLength={1} points="0,92 18,78 30,84 48,52 62,60 80,24 100,2" fill="none" stroke="var(--accent)" strokeWidth={2} vectorEffect="non-scaling-stroke" strokeLinejoin="round" />
              </svg>
              <h2 className={cn(head, "lp-reveal relative whitespace-nowrap text-[clamp(23px,7.3vw,33px)] leading-[1.35]")}>年収を上げたい方だけ、<br /><span className="text-[var(--accent)]">お申し込み</span>ください。</h2>
              <button type="button" onClick={() => setSheet(true)} className={cn(ctaClass, "lp-cta-fx lp-reveal relative mt-7 focus-visible:ring-[var(--bg)] focus-visible:ring-offset-[var(--fg)]")} style={iv(0, "150ms")}>
                {CTA_LABEL}<ArrowRight className="size-5 shrink-0" aria-hidden />
              </button>
            </section>
          </>
        ) : (
          <>
            {/* LP② 問いかけ型：揺れる「？」、好き⇄慣れのスイッチ、点滅するカーソル、回る数字 */}
            <section data-anim className="relative px-5 pb-7 pt-6" aria-labelledby="lp-title">
              <span aria-hidden className={cn(num, "lp-float pointer-events-none absolute -right-4 -top-6 select-none text-[clamp(240px,78vw,330px)] leading-none text-transparent [-webkit-text-stroke:1.5px_var(--accent)] opacity-40")}>?</span>
              <h1 id="lp-title" aria-label="今の仕事が好きですか？それとも、慣れているだけですか？" className={cn(head, "relative text-[clamp(32px,min(10.4vw,6.4dvh),46px)] leading-[1.18] tracking-tight")}>
                <span className="relative block">
                  <span className="lp-line"><span style={iv(0)}>今の仕事が</span></span>
                  <span className="lp-line"><span style={iv(1)}>好きですか？</span></span>
                  <Badge ring="2" text="無料・オンライン・30分・あなた専用・" center={<span className={cn(head, "text-[clamp(10px,3.3vw,15px)]")}>あなた<br />専用</span>}
                    className="inset-y-0 right-0 my-auto size-[clamp(72px,24.5vw,100px)] -rotate-12 bg-[var(--accent)] text-[var(--accent-fg)]" />
                </span>
                <span className="lp-line py-1 text-[clamp(15px,4.6vw,19px)] leading-normal text-[var(--muted)]">
                  <span className="flex! items-center gap-3" style={iv(3)}>それとも、
                    <span aria-hidden className="relative inline-block h-[32px] w-[104px] rounded-full border-2 border-[color:var(--accent)]! [--travel:48px]">
                      <span className="lp-knob absolute left-[2px] top-[2px] h-[24px] w-[50px] overflow-hidden rounded-full bg-[var(--accent)] text-[13px] font-black leading-[24px] text-[var(--accent-fg)]">
                        <span className="lp-knob-words flex flex-col text-center"><span className="h-[24px]">好き</span><span className="h-[24px]">慣れ</span></span>
                      </span>
                    </span>
                  </span>
                </span>
                <span className="lp-line"><span className="relative text-[var(--accent)]" style={iv(4)}>慣れているだけ<span aria-hidden className="lp-underline absolute inset-x-0 bottom-[0.02em] h-[4px] bg-[var(--accent)]" style={iv(0, "1100ms")} /></span></span>
                <span className="lp-line"><span style={iv(5)}>ですか？<span aria-hidden className="lp-caret ml-1 inline-block h-[0.85em] w-[0.1em] translate-y-[0.08em] bg-[var(--accent)]" /></span></span>
              </h1>
              <p className="lp-line relative mt-4 text-[14px] font-medium leading-relaxed text-[var(--muted)]"><span style={iv(6)}>家を買う前に、今の収入を変えられる可能性を確認しませんか？</span></p>
              <div className="relative mt-5"><Stats v={v} /></div>
            </section>
            <p className="sr-only">面白い仕事は、年収アップの先にある。</p>
            <Tapes
              a={["面白い仕事は、年収アップの先にある。", "✳"]}
              b={["今のままでいいのか。", "→", "一度だけ、確認してください。", "→"]}
              aClass={cn(head, "relative z-[1] bg-[var(--accent)] py-3 text-[clamp(22px,7vw,28px)] leading-none text-[var(--accent-fg)]")}
              bClass="bg-[var(--fg)] py-2.5 text-[15px] font-bold leading-none text-[var(--bg)]" />
            <Staff v={v} />
            <section data-anim className="relative overflow-hidden border-t border-[color:var(--line)]! px-5 pb-9 pt-12">
              <span aria-hidden className={cn(num, "lp-parallax pointer-events-none absolute -right-8 top-0 select-none text-[clamp(200px,62vw,260px)] leading-none text-transparent [-webkit-text-stroke:1.5px_var(--accent)] opacity-[0.18]")}>?</span>
              <h2 className={cn(head, "lp-reveal relative whitespace-nowrap text-[clamp(25px,8vw,36px)] leading-[1.3]")}>今のままでいいのか。<br /><span className="text-[var(--accent)]">一度だけ、<br />確認してください。</span></h2>
              <button type="button" onClick={() => setSheet(true)} className={cn(ctaClass, "lp-cta-fx lp-reveal relative mt-7")} style={iv(0, "150ms")}>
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
        <div className={cn("fixed inset-x-0 bottom-0 z-30 border-t border-[color:var(--line)]! px-4 pb-[calc(10px+env(safe-area-inset-bottom))] pt-2.5", v === 3 ? "border-[color:var(--dk2)]! bg-[var(--dk2)]" : "bg-[var(--bg)]")}>
          <div className="mx-auto max-w-[480px]">
            {v === 3 ? (
              <button type="button" onClick={() => setSheet(true)} data-testid="lp-cta" aria-label={ADVISOR_CTA}
                className="lp-cta-fx lp3-cta flex h-[62px] w-full items-center justify-between gap-2 rounded-xl bg-[var(--cta-bg)] pl-4 pr-2.5 text-left text-[var(--cta-fg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-[#121212]">
                <span className="min-w-0">
                  <span className="block text-[clamp(15px,4.5vw,17px)] font-black leading-tight">無料キャリア面談を予約する</span>
                  <span className="mt-0.5 block truncate text-[11.5px] font-bold opacity-75 tabular-nums"><Suspense fallback="30分・オンライン"><FirstSlotLabel slots={slots} /></Suspense></span>
                </span>
                <span className="grid size-10 shrink-0 place-items-center rounded-full bg-[var(--cta-fg)] text-[var(--cta-bg)]"><ArrowRight className="size-5" aria-hidden /></span>
              </button>
            ) : (
              <button type="button" onClick={() => setSheet(true)} className={cn(ctaClass, "lp-cta-fx")} data-testid="lp-cta">
                {CTA_LABEL}<ArrowRight className="size-5 shrink-0" aria-hidden />
              </button>
            )}
          </div>
        </div>
      ) : null}

      {/* 申し込み（日時の予約）：下から出るシート */}
      {sheet ? (
        <div className="lp-sheet-bg fixed inset-0 z-40 flex items-end bg-black/50" onClick={(e) => { if (e.target === e.currentTarget) setSheet(false); }}>
          <div role="dialog" aria-modal="true" aria-labelledby="lp-sheet-title" className="lp-sheet mx-auto flex max-h-[92dvh] w-full max-w-[480px] flex-col rounded-t-xl bg-[var(--sheet)] text-[var(--fg)]">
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
                    <fieldset className="grid grid-cols-1 gap-1.5">
                      <legend className="mb-2 text-[12px] text-[var(--muted)]">つながりやすい時間帯</legend>
                      {Object.entries(PREFERRED_TIME_LABEL).map(([val, l]) => (
                        <label key={val} className="flex cursor-pointer items-center gap-2.5 rounded-md border border-[color:var(--line)]! px-3 py-2.5 text-[13px] has-[:checked]:border-[color:var(--accent)]!">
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
