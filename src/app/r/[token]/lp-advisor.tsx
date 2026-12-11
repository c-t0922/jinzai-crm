"use client";
import { Suspense, use, useState } from "react";
import { ArrowRight, Check, ChevronDown, RotateCcw } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Day } from "./lp-mobile";

/**
 * LP③ 面談担当・西島のイラスト入り（2026-12-11 社長指示）。
 *  - 「反応した人には西島の紹介文を含めて LP を送りたい。転職ではなくキャリア面談として」
 *  - 「候補B（似顔絵）のデザインを、プロの Web デザイナーが作ったように」
 *  - 「単調でワクワク感がない。Apple・Amazon の役員が考えたような動線で、2 人に 1 人が予約したくなるように。
 *     AI が作ったように見せず、手の込んだ風に」
 * 方針：
 *  - 最初の画面で「本物の空き日時」を見せ、1 タップでその日時の予約画面を開く（迷う手間を減らす）
 *  - 30 秒のタイプ診断で「自分ごと」にしてから予約に誘う。診断は目安で、結果ごとに面談で話すことを示すだけ
 *  - 紙・マスキングテープ・手書きの丸や矢印で、人の手で作った温度を出す。手書き文字は使う字だけの書体（約 10KB）
 *  - 実績の数字（面談人数・年収 1,000 万円の社員など）は確認できていないので載せない。西島の紹介は LP①② と同じ事実だけ
 * 予約・電話希望・停止の動きは MobileLp と共通（このコンポーネントは本文だけ）。
 */
export const ADVISOR_CTA = "無料キャリア面談を予約する";

/**
 * LP③ の配色（2026-12-11 社長「派手すぎる → 落ち着いた安心感のある色に。大幅に変えてよい」）。
 * dk＝最初の画面・流れ・最後の面、dk2＝流れる帯・画面下の固定ボタンの帯、on-dk＝その上の文字、hl＝見出しの強調、cta＝予約ボタン。
 */
const rgba = (hex: string, a: number) => { const n = parseInt(hex.slice(1), 16); return `rgb(${n >> 16} ${(n >> 8) & 255} ${n & 255} / ${a})`; };
function palette(p: { dk: string; dk2: string; onDk: string; hl: string; hlBg: string; hlBgFg: string; hlOnDk: string; band: string; ctaBg: string; ctaFg: string; accent: string; hot: string; calm: string; paper: string; tint: string; dot: string }) {
  return {
    "--dk": p.dk, "--dk2": p.dk2, "--on-dk": p.onDk, "--on-dk-85": rgba(p.onDk, 0.88), "--on-dk-75": rgba(p.onDk, 0.78), "--on-dk-65": rgba(p.onDk, 0.68),
    "--on-dk-50": rgba(p.onDk, 0.5), "--on-dk-06": rgba(p.onDk, 0.07), "--hl": p.hl, "--hl-bg": p.hlBg, "--hl-bg-fg": p.hlBgFg, "--hl-on-dk": p.hlOnDk,
    "--band-fg": p.band, "--cta-bg": p.ctaBg, "--cta-fg": p.ctaFg, "--accent": p.accent, "--hot": p.hot, "--calm": p.calm, "--paper": p.paper, "--bg": p.paper,
    "--tint": p.tint, "--dot": p.dot,
  } as React.CSSProperties;
}
export const LP3_PALETTES = {
  forest: palette({ dk: "#26463c", dk2: "#1c372f", onDk: "#f7f3ea", hl: "#e8d3a6", hlBg: "#e8d3a6", hlBgFg: "#1f2b26", hlOnDk: "#e8d3a6", band: "#e8d3a6", ctaBg: "#e8d3a6", ctaFg: "#1f2b26", accent: "#2f6b57", hot: "#c4835f", calm: "#edf1ec", paper: "#f8f5ef", tint: "#e8f0eb", dot: "#ffffff" }),
  slate: palette({ dk: "#3a4b5c", dk2: "#2c3a48", onDk: "#f5f6f8", hl: "#e6d3ad", hlBg: "#e6d3ad", hlBgFg: "#23303c", hlOnDk: "#e6d3ad", band: "#e6d3ad", ctaBg: "#e6d3ad", ctaFg: "#23303c", accent: "#3f6187", hot: "#c08a6a", calm: "#eef1f4", paper: "#f7f6f3", tint: "#e9eff5", dot: "#ffffff" }),
  linen: palette({ dk: "#efe9df", dk2: "#3d4b44", onDk: "#25312b", hl: "#2f6b57", hlBg: "#dfe9e1", hlBgFg: "#25312b", hlOnDk: "#2f6b57", band: "#efe9df", ctaBg: "#2f6b57", ctaFg: "#ffffff", accent: "#2f6b57", hot: "#c4835f", calm: "#f6f2ea", paper: "#fbf9f5", tint: "#e8f0eb", dot: "#25312b" }),
};
export const LP3_PALETTE = LP3_PALETTES.linen;


const iv = (i: number, d?: string) => ({ "--i": i, ...(d ? { "--d": d } : {}) }) as React.CSSProperties;
/** 手書きの書体（scripts/lp-font-subset.py で使う字だけにした Klee One） */
const hand = "[font-family:'LP_Hand','Klee_One',cursive]";

const WD = ["日", "月", "火", "水", "木", "金", "土"];
const slotParts = (iso: string) => {
  const d = new Date(new Date(iso).getTime() + 9 * 3600_000);
  return { md: `${d.getUTCMonth() + 1}/${d.getUTCDate()}`, w: WD[d.getUTCDay()], t: `${String(d.getUTCHours()).padStart(2, "0")}:${String(d.getUTCMinutes()).padStart(2, "0")}` };
};
/** 空いている日時を早い順に n 件（同じ日に偏らないよう、1 日 2 件まで） */
function nextSlots(days: Day[], n: number) {
  const out: string[] = [];
  for (const d of days) {
    let k = 0;
    for (const s of d.slots) if (s.ok && k < 2 && out.length < n) { out.push(s.at); k++; }
    if (out.length >= n) break;
  }
  return out;
}

/* ---------------- 手描きの飾り（SVG。線が描かれるように出る） ---------------- */
function HandCircle({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 200 90" preserveAspectRatio="none" className={cn("pointer-events-none absolute overflow-visible", className)}>
      <path className="lp-draw" pathLength={1} d="M150 10 C 95 -2, 18 8, 8 40 C 0 70, 70 86, 128 80 C 180 74, 198 52, 190 30 C 183 12, 150 4, 112 8" fill="none" stroke="currentColor" strokeWidth={3.2} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
function HandArrow({ className, style }: { className?: string; style?: React.CSSProperties }) {
  return (
    <svg aria-hidden viewBox="0 0 80 60" className={cn("pointer-events-none overflow-visible", className)} style={style}>
      <path className="lp-draw" pathLength={1} d="M6 6 C 14 34, 34 50, 70 48 M58 38 L71 48 L58 56" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
function Squiggle({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 120 12" preserveAspectRatio="none" className={cn("pointer-events-none overflow-visible", className)}>
      <path className="lp-draw" pathLength={1} d="M2 8 Q 12 1, 22 7 T 42 7 T 62 7 T 82 7 T 102 7 T 118 6" fill="none" stroke="currentColor" strokeWidth={2.6} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}
/** 回るシール（無料・30分・オンライン） */
function Sticker({ className }: { className?: string }) {
  return (
    <div aria-hidden className={cn("lp-badge-in grid size-[92px] place-items-center rounded-full bg-[var(--accent)] text-[var(--white)] shadow-[0_12px_30px_-14px_var(--shade-1)]", className)}>
      <svg viewBox="0 0 100 100" className="lp-spin absolute size-[92px]" data-anim>
        <defs><path id="lp3-ring" d="M50 50 m-37 0 a37 37 0 1 1 74 0 a37 37 0 1 1 -74 0" /></defs>
        <text fill="currentColor" fontSize="10.5" fontWeight="700" textLength={228} lengthAdjust="spacing"><textPath href="#lp3-ring" textLength={228} lengthAdjust="spacing">相談無料 ・ 30分 ・ オンライン ・</textPath></text>
      </svg>
      <span className="relative text-center text-[22px] font-black leading-none tracking-tight">¥0</span>
    </div>
  );
}
/** 帯の区切りの星（文字の ✳ ではなく図形で描く） */
const Star = ({ className }: { className?: string }) => (
  <svg aria-hidden viewBox="0 0 20 20" className={cn("shrink-0", className)}><path d="M10 0l2.6 7.4L20 10l-7.4 2.6L10 20l-2.6-7.4L0 10l7.4-2.6z" fill="currentColor" /></svg>
);
/** マスキングテープ */
const Tape = ({ className }: { className?: string }) => <span aria-hidden className={cn("lp3-tape absolute h-6 w-[86px]", className)} />;

/* ---------------- 最短の空き日時（1 タップで予約画面へ） ---------------- */
function QuickSlots({ slots, onPick, onMore, tone = "light" }: { slots: Promise<Day[]>; onPick: (at: string) => void; onMore: () => void; tone?: "light" | "dark" }) {
  const days = use(slots);
  const list = nextSlots(days, 3);
  const dark = tone === "dark";
  if (list.length === 0) {
    return (
      <button type="button" onClick={onMore} className={cn("mt-3 w-full rounded-xl border-2 border-dashed px-4 py-3 text-left text-[13px] font-semibold", dark ? "border-[color:var(--on-dk-50)] text-[var(--on-dk)]" : "border-[color:var(--ink-25)]")}>
        電話で相談する（空きを調整中）
      </button>
    );
  }
  return (
    <div className="mt-3 grid grid-cols-3 gap-2" data-testid="lp3-quick-slots">
      {list.map((at, i) => {
        const p = slotParts(at);
        return (
          <button key={at} type="button" onClick={() => onPick(at)} style={iv(i)}
            className={cn("lp3-chip group flex min-h-[74px] flex-col items-center justify-center rounded-xl border-2 px-1 py-2 tabular-nums motion-safe:transition-transform active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2",
              dark ? "border-[color:var(--ink)] bg-[var(--white)] text-[var(--ink)] shadow-[0_4px_14px_-8px_var(--shade-2)] focus-visible:ring-[var(--white)] focus-visible:ring-offset-[var(--dk)]" : "border-[color:var(--ink)] bg-[var(--white)] shadow-[0_4px_14px_-8px_var(--shade-2)] focus-visible:ring-[var(--accent)]")}>
            <span className="text-[11px] font-semibold text-[var(--mute)]">{p.md}（{p.w}）</span>
            <span className="text-[20px] font-black leading-tight tracking-tight">{p.t}</span>
            <span className="mt-0.5 whitespace-nowrap text-[10.5px] font-bold text-[var(--accent)]">予約する</span>
          </button>
        );
      })}
    </div>
  );
}
function QuickSlotsFallback({ dark }: { dark?: boolean }) {
  return (
    <div className="mt-3 grid grid-cols-3 gap-2" role="status" aria-label="空いている日時を確認しています">
      {[0, 1, 2].map((i) => <span key={i} className={cn("h-[74px] animate-pulse rounded-xl", dark ? "bg-[var(--white-25)]" : "bg-[var(--ink-07)]")} />)}
    </div>
  );
}
/** 画面下の固定バー用：一番早い空き（例「12/14（月）10:00〜」） */
export function FirstSlotLabel({ slots }: { slots: Promise<Day[]> }) {
  const at = nextSlots(use(slots), 1)[0];
  if (!at) return <>お電話での相談も受付中</>;
  const p = slotParts(at);
  return <>最短 {p.md}（{p.w}）{p.t}〜</>;
}

/* ---------------- 30 秒タイプ診断 ---------------- */
type TypeKey = "up" | "sort" | "try";
const QUIZ: { q: string; a: { t: string; k: TypeKey }[] }[] = [
  { q: "今のお仕事、いちばん近いのは？", a: [{ t: "成果は出しているのに、評価や給料が物足りない", k: "up" }, { t: "このままでいいのか、なんとなく不安", k: "sort" }, { t: "新しいことに挑戦してみたい", k: "try" }] },
  { q: "「あなたの強みは？」と聞かれたら？", a: [{ t: "数字や実績で話せる", k: "up" }, { t: "うまく言葉にできない", k: "sort" }, { t: "人と関わることなら自信がある", k: "try" }] },
  { q: "1年後、どうなっていたい？", a: [{ t: "年収を上げていたい", k: "up" }, { t: "自分に合う働き方を見つけていたい", k: "sort" }, { t: "新しい分野で力を試していたい", k: "try" }] },
];
const TYPES: Record<TypeKey, { name: string; lead: string; talk: string }> = {
  up: { name: "伸びしろ型", lead: "実力に、評価や年収が追いついていないかもしれません。", talk: "今の経験が、ほかの会社ならどう評価されるのかを一緒に確かめます。" },
  sort: { name: "整理型", lead: "強みが言葉になると、選べる道が一気に広がるタイプです。", talk: "これまでのお仕事を一緒に棚卸しして、あなたの強みを言葉にします。" },
  try: { name: "挑戦型", lead: "経験を、新しい場所で活かせる力を持っています。", talk: "今の経験を活かせる分野と、無理のない次の一歩を一緒に考えます。" },
};
const KEYS: TypeKey[] = ["up", "sort", "try"];
/** いちばん多く選んだタイプ。同数なら最初の質問の答えを優先 */
function judge(ans: TypeKey[]): TypeKey {
  const n: Record<TypeKey, number> = { up: 0, sort: 0, try: 0 };
  for (const a of ans) n[a]++;
  const max = Math.max(n.up, n.sort, n.try);
  if (n[ans[0]] === max) return ans[0];
  return KEYS.find((k) => n[k] === max) ?? "up";
}
function Quiz({ onCta }: { onCta: () => void }) {
  const [ans, setAns] = useState<TypeKey[]>([]);
  const step = ans.length;
  const done = step >= QUIZ.length;
  const r = done ? TYPES[judge(ans)] : null;
  return (
    <div className="relative rounded-[20px] border border-[color:var(--ink-15)] bg-[var(--white)] p-5 shadow-[0_14px_36px_-18px_var(--shade-2)]" data-testid="lp3-quiz">
      <div className="flex items-center justify-between text-[12px] font-bold text-[var(--mute)]">
        <span aria-live="polite">{done ? "結果" : `質問 ${step + 1}/${QUIZ.length}`}</span>
        <span className="flex gap-1" aria-hidden>{QUIZ.map((_, i) => <span key={i} className={cn("h-1.5 w-6 rounded-full motion-safe:transition-colors duration-300", i < step || done ? "bg-[var(--accent)]" : "bg-[var(--ink-10)]")} />)}</span>
      </div>
      {!done ? (
        <div key={step} className="lp3-swap">
          <p className="mt-4 text-[19px] font-bold leading-snug">{QUIZ[step].q}</p>
          <div className="mt-4 grid gap-2" role="group" aria-label={QUIZ[step].q}>
            {QUIZ[step].a.map((a) => (
              <button key={a.t} type="button" onClick={() => setAns((x) => [...x, a.k])}
                className="flex min-h-[52px] items-center justify-between gap-3 rounded-xl border border-[color:var(--ink-15)] bg-[var(--paper)] px-4 py-3 text-left text-[14px] font-semibold leading-snug motion-safe:transition disabled:opacity-50 active:scale-[0.98] active:bg-[var(--accent)] active:text-[var(--on-dk)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]">
                {a.t}<ArrowRight className="size-4 shrink-0 opacity-40" aria-hidden />
              </button>
            ))}
          </div>
        </div>
      ) : r ? (
        <div className="lp3-swap" role="status">
          <p className="mt-4 text-[12px] font-semibold text-[var(--mute)]">あなたは…</p>
          <p className="relative mt-1 inline-block text-[34px] font-black leading-none tracking-tight">
            {r.name}
            <Squiggle className="absolute -bottom-2.5 left-0 h-3 w-full text-[var(--hot)]" />
          </p>
          <p className="mt-3 text-[14px] font-semibold leading-relaxed">{r.lead}</p>
          <div className="mt-4 rounded-xl bg-[var(--tint)] p-4">
            <p className="text-[12px] font-bold text-[var(--accent)]">西島との面談では</p>
            <p className="mt-1 text-[13.5px] leading-relaxed text-[var(--body)]">{r.talk}</p>
          </div>
          <button type="button" onClick={onCta} className="lp-cta-fx mt-4 flex h-14 w-full items-center justify-between rounded-xl bg-[var(--accent)] px-5 text-[15px] font-bold text-[var(--on-dk)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] focus-visible:ring-offset-2">
            この話を西島に聞いてみる<ArrowRight className="size-5" aria-hidden />
          </button>
          <button type="button" onClick={() => setAns([])} className="mt-3 flex w-full items-center justify-center gap-1.5 text-[12px] text-[var(--mute)] underline-offset-4 hover:underline">
            <RotateCcw className="size-3.5" aria-hidden />もう一度やる
          </button>
          <p className="mt-2 text-center text-[10.5px] text-[var(--mute)]">※ かんたんな目安です。</p>
        </div>
      ) : null}
    </div>
  );
}

/* ---------------- 面談の様子（会話の例） ---------------- */
const CHAT: { me?: boolean; t: string }[] = [
  { me: true, t: "転職するか決めていなくても、大丈夫ですか？" },
  { t: "もちろんです。まずは今のお仕事の話を聞かせてください。" },
  { me: true, t: "強みと言われても、思いつかなくて…" },
  { t: "一緒に振り返ると、意外なところに出てきますよ。そこから整理しましょう。" },
];
const Avatar = ({ className }: { className?: string }) => (
  // eslint-disable-next-line @next/next/no-img-element -- 静的な小さい画像。next/image の最適化サーバーを通さず軽くする
  <img src="/lp/nishijima.v1.webp" alt="" aria-hidden width={720} height={567} className={cn("shrink-0 rounded-full border border-[color:var(--ink-15)] bg-[var(--paper)] object-cover object-[50%_18%]", className)} />
);

const FAQ = [
  { q: "本当に無料ですか？", a: "はい。相談料はかかりません。" },
  { q: "転職するつもりがなくても大丈夫？", a: "大丈夫です。今の会社で伸ばす道も含めて、一緒に考えます。" },
  { q: "何か準備は必要ですか？", a: "特に必要ありません。スマホがあれば参加できます（Google Meet）。" },
  { q: "無理に転職を勧められませんか？", a: "転職を無理に勧めることはありません。決めるのは、話してからで大丈夫です。" },
];

export function AdvisorLp({ honor, senderName, slots, onCta, onPick }: { honor: string | null; senderName: string; slots: Promise<Day[]>; onCta: () => void; onPick: (at: string) => void }) {
  return (
    <div className="lp3 bg-[var(--paper)] text-[var(--ink)]">
      {/* ===== ファーストビュー（2026-12-11 社長「色が地味」「TOPで離脱しないように」）=====
          鮮やかな青に、見出し・西島の似顔絵・本物の空き日時まで 1 画面（390×844 で固定ボタンの上）に収める */}
      <section className="relative overflow-hidden bg-[var(--dk)] px-5 pb-6 pt-3 text-[var(--on-dk)]" aria-labelledby="lp-title">
        <div aria-hidden className="lp3-dots pointer-events-none absolute inset-0 opacity-[0.07]" />
        <div className="relative flex items-center justify-between gap-2 text-[11px] font-semibold">
          <span className="truncate text-[var(--on-dk-75)]">{senderName}</span>
          <span className="shrink-0 rounded-full bg-[var(--hl-bg)] px-2.5 py-1 font-bold text-[var(--hl-bg-fg)]" data-testid="lp-name">{honor ? `${honor}専用` : "あなた専用"}</span>
        </div>
        <p className="lp-line relative mt-4 text-[12px] font-bold">
          <span style={iv(0)}><span className="mr-2 inline-block rounded-[4px] bg-[var(--white)] px-2 py-0.5 text-[var(--accent)]">無料キャリア面談</span>30分・オンライン</span>
        </p>
        <h1 id="lp-title" aria-label="その頑張り、年収に変えませんか。" className="relative mt-3 text-[clamp(34px,11vw,48px)] font-black leading-[1.12] tracking-[-0.04em]">
          <span className="lp-line"><span style={iv(1)}>その頑張り、</span></span>
          <span className="lp-line lp3-open"><span style={iv(2)}><span className="relative inline-block px-1 text-[var(--hl)]">年収<HandCircle className="-left-2 -top-1.5 h-[calc(100%+12px)] w-[calc(100%+16px)] text-[var(--hot)]" /></span>に</span></span>
          <span className="lp-line"><span style={iv(3)}>変えませんか。</span></span>
        </h1>

        {/* 似顔絵（テープで貼った写真）と、ひと言・3 つの安心 */}
        <div className="relative mt-5 grid grid-cols-[52%_1fr] items-center gap-3">
          <div className="relative">
            <figure className="lp3-pop relative rotate-[-3deg] rounded-[5px] bg-[var(--white)] p-1.5 pb-7 shadow-[0_16px_30px_-12px_var(--shade-2)]">
              <Tape className="-top-2.5 left-3 w-[58px] rotate-[-10deg]" />
              <div className="overflow-hidden rounded-[2px]">
                {/* eslint-disable-next-line @next/next/no-img-element -- 先読み済みの静的画像（約27KB） */}
                <img src="/lp/nishijima.v1.webp" alt="面談担当の西島" width={720} height={567} fetchPriority="high" className="lp-portrait block aspect-[4/3.6] w-full object-cover object-[55%_20%]" />
              </div>
              <figcaption className={cn("absolute inset-x-0 bottom-1 text-center text-[14px] text-[var(--ink)]", hand)}>面談担当の西島です</figcaption>
            </figure>
            <Sticker className="absolute -right-5 -top-5 size-[66px] rotate-[10deg] bg-[var(--hot)]! [&>svg]:size-[66px] [&>span]:text-[16px]" />
          </div>
          <ul className="grid gap-2 text-[clamp(12.5px,3.6vw,14px)] font-bold leading-tight">
            {["相談は無料", "30分だけ", "転職しなくてもOK"].map((t, i) => (
              <li key={t} className="lp-line"><span style={iv(4 + i)}><span className="flex items-center gap-1.5"><span className="grid size-[18px] shrink-0 place-items-center rounded-full bg-[var(--hl-bg)] text-[var(--hl-bg-fg)]"><Check className="size-3" strokeWidth={3.5} aria-hidden /></span>{t}</span></span></li>
            ))}
          </ul>
        </div>

        {/* 最短の空き：1 タップでその日時の予約画面へ */}
        <div className="lp3-pop relative mt-5 rounded-2xl bg-[var(--white)] p-3.5 text-[var(--ink)] shadow-[0_12px_30px_-14px_var(--shade-1)]" style={iv(0, "250ms")}>
          <div className="flex items-center justify-between gap-2">
            <p className="text-[14px] font-black">いちばん早い空き<span className="ml-1.5 text-[11px] font-bold text-[var(--mute)]">タップで予約</span></p>
            <p className="flex shrink-0 items-center gap-1.5 text-[11px] font-bold text-[var(--ok)]">受付中</p>
          </div>
          <Suspense fallback={<QuickSlotsFallback />}>
            <QuickSlots slots={slots} onPick={onPick} onMore={onCta} />
          </Suspense>
          <button type="button" onClick={onCta} className="mt-2 flex w-full items-center justify-center gap-1 py-1.5 text-[12.5px] font-bold text-[var(--accent)]">
            ほかの日時を見る<ArrowRight className="size-4" aria-hidden />
          </button>
        </div>
      </section>

      {/* ===== 流れる帯 ===== */}
      <div className="relative overflow-hidden bg-[var(--dk2)] py-3 text-[var(--band-fg)]" aria-hidden data-anim>
        <div className="lp-marquee" style={{ "--speed": "26s" } as React.CSSProperties}>
          {[0, 1].map((k) => (
            <span key={k} className="flex shrink-0 items-center gap-5 pr-5 text-[15px] font-black tracking-tight">
              {["相談無料", "30分だけ", "スマホで参加", "転職しなくてもOK", "西島が直接お話しします"].map((t) => (
                <span key={t} className="flex items-center gap-5 whitespace-nowrap">{t}<Star className="size-3.5 text-[var(--hot)]" /></span>
              ))}
            </span>
          ))}
        </div>
      </div>

      {/* ===== 30 秒タイプ診断 ===== */}
      <section className="bg-[var(--calm)] px-5 pb-14 pt-14" aria-labelledby="lp3-quiz">
        <div className="lp-reveal">
          <h2 id="lp3-quiz" className="text-[clamp(26px,8vw,32px)] font-black leading-[1.3] tracking-[-0.03em]">30秒でわかる、<br />あなたのキャリアタイプ</h2>
          <p className="mt-2 text-[13px] font-semibold text-[var(--body)]">3つの質問に、タップで答えるだけ。</p>
        </div>
        <div className="lp-reveal mt-6" style={iv(0, "120ms")}><Quiz onCta={onCta} /></div>
      </section>

      {/* ===== 西島の紹介：名刺と手紙 ===== */}
      <section className="relative bg-[var(--white)] px-5 pb-16 pt-14" aria-labelledby="lp3-advisor">
        <h2 id="lp3-advisor" className="lp-reveal text-[clamp(26px,8vw,32px)] font-black leading-[1.3] tracking-[-0.03em]">話すのは、<br />この人です。</h2>
        <div className="lp-reveal relative mt-8" style={iv(0, "100ms")}>
          <div className="relative rounded-[16px] border border-[color:var(--ink-15)] bg-[var(--paper)] p-5 shadow-[0_14px_36px_-18px_var(--shade-2)]">
            <div className="flex items-center gap-4">
              <Avatar className="size-[68px]" />
              <div className="min-w-0">
                <p className="text-[12px] font-bold text-[var(--mute)]">キャリアアドバイザー</p>
                <p className="mt-1 text-[28px] font-black leading-none tracking-tight">西島<span className="ml-2 text-[12px] font-semibold tracking-normal text-[var(--mute)]">面談担当</span></p>
              </div>
            </div>
            <ul className="mt-5 grid gap-2.5 border-t-2 border-dashed border-[color:var(--ink-20)] pt-4 text-[14px] font-semibold">
              {["20代で、不動産会社の役員に昇格", "男性中心の業界で、成果を出してきた", "あなたの強みと適性を、直接確認します"].map((t) => (
                <li key={t} className="flex items-start gap-2.5"><span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-[var(--accent)] text-[var(--on-dk)]"><Check className="size-3" strokeWidth={3.5} aria-hidden /></span>{t}</li>
              ))}
            </ul>
          </div>
          {/* 手紙（付箋） */}
          <div className="relative -mt-2 ml-auto w-[90%] rotate-[1.8deg] rounded-[4px] bg-[var(--note)] p-5 pt-6 shadow-[0_14px_28px_-16px_var(--shade-3)]">
            <Tape className="-top-3 left-1/2 -translate-x-1/2 rotate-[-3deg]" />
            <p className={cn("text-[16.5px] leading-[1.85] text-[var(--body)]", hand)}>はじめまして、西島です。<br />あなたの頑張りが、ちゃんと報われる道を一緒に考えます。転職ありきの話はしません。</p>
            <p className={cn("mt-1 text-right text-[18px]", hand)}>― 西島</p>
          </div>
        </div>
      </section>

      {/* ===== 面談の様子（会話の例） ===== */}
      <section className="px-5 pb-14 pt-14" aria-labelledby="lp3-chat">
        <h2 id="lp3-chat" className="lp-reveal text-[clamp(24px,7.4vw,30px)] font-black leading-[1.35] tracking-[-0.03em]">面談では、<br />こんな話をします。</h2>
        <p className="lp-reveal mt-2 text-[12px] text-[var(--mute)]">やりとりの一例です</p>
        <div className="mt-6 grid gap-3">
          {CHAT.map((c, i) => (
            <div key={i} className={cn("lp-reveal flex items-end gap-2", c.me && "justify-end")} style={iv(0, `${i * 160}ms`)}>
              {!c.me ? <Avatar className="size-9" /> : null}
              <p className={cn("max-w-[78%] rounded-[18px] px-4 py-3 text-[14px] leading-relaxed",
                c.me ? "rounded-br-[4px] bg-[var(--accent)] font-semibold text-[var(--on-dk)]" : "rounded-bl-[4px] border border-[color:var(--ink-15)] bg-[var(--white)]")}>{c.t}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ===== 予約までの流れ ===== */}
      <section className="bg-[var(--dk)] px-5 pb-14 pt-14 text-[var(--on-dk)]" aria-labelledby="lp3-flow">
        <h2 id="lp3-flow" className="lp-reveal text-[clamp(26px,8vw,32px)] font-black leading-[1.3] tracking-[-0.03em]">予約は、1分で<br />終わります。</h2>
        <ol className="mt-8 grid gap-3">
          {[
            { t: "このページで日時を選ぶ", d: "空いている時間をタップするだけ。" },
            { t: "オンラインで30分話す", d: "スマホで参加できます（Google Meet）。" },
            { t: "強みと道すじを持ち帰る", d: "その場で何かを決める必要はありません。" },
          ].map((s, i) => (
            <li key={s.t} className="lp-reveal flex items-center gap-4 rounded-2xl bg-[var(--on-dk-06)] p-4" style={iv(0, `${i * 110}ms`)}>
              <span className="grid size-12 shrink-0 place-items-center rounded-full border-2 border-[var(--hl-on-dk)] text-[22px] font-black text-[var(--hl-on-dk)]">{i + 1}</span>
              <div><p className="text-[15.5px] font-bold">{s.t}</p><p className="mt-0.5 text-[12.5px] text-[var(--on-dk-65)]">{s.d}</p></div>
            </li>
          ))}
        </ol>
      </section>

      {/* ===== よくある質問 ===== */}
      <section className="px-5 pb-14 pt-14" aria-labelledby="lp3-faq">
        <h2 id="lp3-faq" className="lp-reveal text-[clamp(24px,7.4vw,30px)] font-black tracking-[-0.03em]">気になること</h2>
        <div className="lp-reveal mt-5 divide-y-2 divide-[color:var(--ink-10)] border-y-2 border-[color:var(--ink)]">
          {FAQ.map((f) => (
            <details key={f.q} className="group">
              <summary className="flex min-h-[56px] cursor-pointer list-none items-center justify-between gap-3 py-3 text-[15px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] [&::-webkit-details-marker]:hidden">
                <span><span className="mr-2 text-[var(--accent)]">Q.</span>{f.q}</span>
                <ChevronDown className="size-5 shrink-0 motion-safe:transition-transform duration-300 group-open:rotate-180" aria-hidden />
              </summary>
              <p className="pb-4 pl-7 text-[14px] leading-relaxed text-[var(--body)]">{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      {/* ===== 最後の後押し：青の多面体と、もう一度空き日時 ===== */}
      <section className="relative overflow-hidden bg-[var(--dk)] px-5 pb-12 pt-14 text-[var(--on-dk)]" aria-labelledby="lp3-last">
        <div aria-hidden className="lp3-dots pointer-events-none absolute inset-0 opacity-[0.07]" />
        <div className="relative">
          <h2 id="lp3-last" className="lp-reveal text-[clamp(30px,9.4vw,40px)] font-black leading-[1.22] tracking-[-0.04em]">まずは30分、<br />話してみませんか。</h2>
          <p className="lp-reveal mt-3 text-[13.5px] leading-relaxed text-[var(--on-dk-85)]">相談は無料です。話を聞くだけでも大丈夫です。</p>
          <div className="lp-reveal mt-6">
            <Suspense fallback={<QuickSlotsFallback dark />}>
              <QuickSlots slots={slots} onPick={onPick} onMore={onCta} tone="dark" />
            </Suspense>
          </div>
          <button type="button" onClick={onCta} className="lp-cta-fx lp-reveal mt-4 flex h-[60px] w-full items-center justify-between rounded-xl border border-[color:var(--cta-bg)] bg-[var(--cta-bg)] px-5 text-[16px] font-bold text-[var(--cta-fg)] shadow-[0_8px_20px_-10px_var(--shade-1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--white)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--dk)]">
            {ADVISOR_CTA}<ArrowRight className="size-5" aria-hidden />
          </button>
        </div>
      </section>
    </div>
  );
}
