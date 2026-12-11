"use client";
import { Suspense, use } from "react";
import type { Day } from "./lp-mobile";

/**
 * LP③ 面談担当・西島のイラスト入り（2026-12-11 社長指示）。
 *  - 反応した人に、西島の紹介入りで「転職ではなくキャリア面談」として案内するページ
 *  - 「TOP で離脱しない」「面談予約は必ず追従」「落ち着き・安心感のある色」「AI 感は必ず直す」
 * 作り：.claude/skills/hallmark のテーマ Atelier（石灰塗りの紙・焦げ茶の墨・細い罫線・綿の厚紙・明朝の細字・色は青みの灰だけ）。
 *  - 仕事は「予約」。最初の画面に、見出し・ひとこと・西島の似顔絵（台紙に貼った版画のように）・本物の空き日時を置く
 *  - 予約の空き日時は厚紙のカードに、罫線の時間割として刷る。押すとその日時を選んだ予約画面が開く
 *  - 画面下の予約ボタンは常に出す（MobileLp）
 *  - 実績の数字・お客様の声は確認できていないので載せない。西島の紹介は LP①② と同じ事実だけ
 */
export const ADVISOR_CTA = "無料キャリア面談を予約する";

/** 配色（hallmark Atelier の token を、そのまま CSS 変数に） */
export const LP3_PALETTE = {
  "--paper": "oklch(94.5% 0.010 76)", "--paper-2": "oklch(91.8% 0.013 74)", "--ink": "oklch(22% 0.024 52)", "--ink-2": "oklch(33% 0.018 54)",
  "--muted": "oklch(47% 0.014 60)", "--rule": "oklch(81% 0.011 70)", "--accent": "oklch(41% 0.075 248)", "--focus": "oklch(50% 0.095 248)",
  "--card": "oklch(97.6% 0.007 82)", "--card-edge": "oklch(86% 0.012 72)", "--card-lit": "oklch(98.4% 0.006 84)", "--card-shade": "oklch(96.4% 0.008 78)",
  "--lit": "oklch(99.6% 0.004 85 / 0.9)", "--press": "oklch(30% 0.03 55 / 0.16)",
  "--shadow-card": "0 0 0 1px oklch(30% 0.03 55 / 0.05), 0.5px 1px 1px oklch(30% 0.03 55 / 0.08), 3px 8px 14px -6px oklch(30% 0.03 55 / 0.14), 14px 36px 64px -28px oklch(30% 0.03 55 / 0.3)",
  "--bg": "oklch(94.5% 0.010 76)", "--fg": "oklch(22% 0.024 52)", "--line": "oklch(81% 0.011 70)", "--soft": "oklch(91.8% 0.013 74)",
  "--sheet": "oklch(97.6% 0.007 82)", "--accent-fg": "oklch(96% 0.008 76)",
  "--head": "'LP Mincho', 'Hiragino Mincho ProN', 'Yu Mincho', serif",
} as React.CSSProperties;

const d = (ms: number) => ({ "--d": `${ms}ms` }) as React.CSSProperties;
const WD = ["日", "月", "火", "水", "木", "金", "土"];
const parts = (iso: string) => {
  const t = new Date(new Date(iso).getTime() + 9 * 3600_000);
  return { md: `${t.getUTCMonth() + 1}月${t.getUTCDate()}日`, w: WD[t.getUTCDay()], hm: `${String(t.getUTCHours()).padStart(2, "0")}:${String(t.getUTCMinutes()).padStart(2, "0")}` };
};
/** 空いている日を早い順に n 日、それぞれ早い時間を 3 つまで */
function nextDays(days: Day[], n: number) {
  return days.filter((x) => x.slots.some((s) => s.ok)).slice(0, n).map((x) => ({ date: x.date, slots: x.slots.filter((s) => s.ok).slice(0, 3).map((s) => s.at) }));
}

/** 空き日時の時間割（厚紙のカード）。時間を押すと、その日時を選んだ予約画面が開く */
function Timetable({ slots, onPick, onMore }: { slots: Promise<Day[]>; onPick: (at: string) => void; onMore: () => void }) {
  const list = nextDays(use(slots), 3);
  if (list.length === 0) {
    return <p className="px-1 py-4 text-[14px] text-[var(--ink-2)]">ただいま空きを調整しています。<button type="button" onClick={onMore} className="lp3-link font-semibold text-[var(--ink)]">電話での相談を申し込む</button></p>;
  }
  return (
    <div className="lp3-ruled" data-testid="lp3-quick-slots">
      {list.map((day) => {
        const p = parts(day.slots[0]);
        return (
          <div key={day.date} className="flex items-center gap-3 py-2.5">
            <p className="w-[5.6em] shrink-0 leading-tight"><span className="lp3-serif block text-[17px]">{p.md}</span><span className="text-[12px] text-[var(--muted)]">{p.w}曜日</span></p>
            <div className="grid flex-1 grid-cols-3 gap-1.5">
              {day.slots.map((at) => (
                <button key={at} type="button" onClick={() => onPick(at)} aria-label={`${p.md}（${p.w}）${parts(at).hm}で予約する`}
                  className="lp3-chip h-11 text-[15px] font-semibold tabular-nums text-[var(--ink)]">{parts(at).hm}</button>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
function TimetableFallback() {
  return <div className="lp3-ruled" role="status" aria-label="空いている日時を確認しています">{[0, 1, 2].map((i) => <div key={i} className="h-[62px] animate-pulse bg-[var(--paper-2)] motion-reduce:animate-none" />)}</div>;
}
/** 画面下の固定ボタン用：一番早い空き（例「最短 12月14日（月）10:00」） */
export function FirstSlotLabel({ slots }: { slots: Promise<Day[]> }) {
  const first = nextDays(use(slots), 1)[0]?.slots[0];
  if (!first) return <>電話での相談も受け付けています</>;
  const p = parts(first);
  return <>最短 {p.md}（{p.w}）{p.hm}</>;
}

function BookingCard({ slots, onPick, onMore, title }: { slots: Promise<Day[]>; onPick: (at: string) => void; onMore: () => void; title: string }) {
  return (
    <div className="lp3-stock px-5 pb-5 pt-6">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="lp3-serif whitespace-nowrap text-[19px]">{title}</p>
        <p className="whitespace-nowrap text-[12px] text-[var(--muted)]">30分・オンライン・無料</p>
      </div>
      <div className="mt-3">
        <Suspense fallback={<TimetableFallback />}><Timetable slots={slots} onPick={onPick} onMore={onMore} /></Suspense>
      </div>
      <button type="button" onClick={onMore} className="lp3-link mt-3 text-[13px] font-semibold text-[var(--ink)]">ほかの日時から選ぶ</button>
    </div>
  );
}

const FLOW = [
  { t: "このページで日時を選ぶ", d: "空いている時間を押すだけです。" },
  { t: "オンラインで30分お話しする", d: "スマホで参加できます（Google Meet）。" },
  { t: "強みとこれからの道すじを持ち帰る", d: "その場で何かを決める必要はありません。" },
];
const FAQ = [
  { q: "費用はかかりますか", a: "かかりません。相談は無料です。" },
  { q: "転職するつもりがなくても大丈夫ですか", a: "大丈夫です。今の会社で伸ばす道も含めて、一緒に考えます。" },
  { q: "準備は必要ですか", a: "特に必要ありません。スマホがあれば参加できます。" },
  { q: "転職を勧められませんか", a: "無理に勧めることはありません。決めるのは、話してからで大丈夫です。" },
];

export function AdvisorLp({ honor, senderName, slots, onCta, onPick }: { honor: string | null; senderName: string; slots: Promise<Day[]>; onCta: () => void; onPick: (at: string) => void }) {
  return (
    <div className="lp3 bg-[var(--paper)] text-[var(--ink-2)]">
      {/* ===== 最初の画面：見出し・ひとこと・似顔絵・空き日時 ===== */}
      <section className="px-5 pb-8 pt-3" aria-labelledby="lp-title">
        <div className="flex items-center justify-between gap-2 border-b border-[color:var(--rule)] pb-2.5 text-[12px]">
          <span className="truncate text-[var(--muted)]">{senderName}</span>
          <span className="shrink-0 text-[var(--ink)]" data-testid="lp-name">{honor ? `${honor}へのご案内` : "あなたへのご案内"}</span>
        </div>
        <h1 id="lp-title" className="lp3-serif lp3-fade mt-7 text-[clamp(34px,10.4vw,46px)] leading-[1.22]">その頑張り、<br />年収に<br />変えませんか。</h1>
        <div className="mt-6 grid grid-cols-[minmax(0,1fr)_42%] items-end gap-4">
          <div className="lp3-fade" style={d(150)}>
            <p className="text-[14.5px] leading-[1.85]">面談担当の西島が、あなたの強みとこれからを一緒に整理します。転職するかは、話してから決めて大丈夫です。</p>
          </div>
          <figure className="lp3-fade" style={d(250)}>
            <div className="lp3-mat">
              {/* eslint-disable-next-line @next/next/no-img-element -- 先読み済みの静的画像（約27KB） */}
              <img src="/lp/nishijima.v1.webp" alt="面談担当の西島" width={720} height={567} fetchPriority="high" className="block aspect-[4/5] w-full object-cover object-[55%_15%]" />
            </div>
            <figcaption className="mt-2 text-[12px] leading-snug"><span className="text-[var(--ink)]">西島</span><span className="text-[var(--muted)]">　面談担当</span></figcaption>
          </figure>
        </div>
        <div className="lp3-fade mt-7" style={d(350)}>
          <BookingCard slots={slots} onPick={onPick} onMore={onCta} title="いま空いている日時" />
        </div>
      </section>

      {/* ===== ひとこと（面談の考え方） ===== */}
      <section className="border-t border-[color:var(--rule)] px-5 py-12" aria-labelledby="lp3-statement">
        <h2 id="lp3-statement" className="lp3-serif lp-reveal text-[clamp(24px,7.2vw,30px)] leading-[1.5]">転職を勧める面談では<br />ありません。<br />あなたの仕事を、<br />言葉にする30分です。</h2>
        <p className="lp3-dropcap lp-reveal mt-6 text-[15px] leading-[1.9]">頑張っているのに給料が上がらない。今の仕事を続けていいのか迷っている。自分の強みがよく分からない。そんなときに、これまでの経験を一緒に振り返り、今の会社で伸ばす道も含めて、現実的な次の一歩を考えます。</p>
      </section>

      {/* ===== 西島の紹介 ===== */}
      <section className="bg-[var(--paper-2)] px-5 py-12" aria-labelledby="lp3-advisor">
        <h2 id="lp3-advisor" className="lp3-serif lp-reveal text-[clamp(24px,7.2vw,30px)] leading-[1.4]">お話しするのは、<br />西島です。</h2>
        <ul className="lp3-ruled lp-reveal mt-6 text-[15px]">
          {["20代で、不動産会社の役員に昇格", "男性中心の業界で、成果を出してきた", "あなたの強みと適性を、直接確かめます"].map((t) => <li key={t} className="py-3.5 text-[var(--ink)]">{t}</li>)}
        </ul>
      </section>

      {/* ===== 当日の流れ ===== */}
      <section className="px-5 py-12" aria-labelledby="lp3-flow">
        <h2 id="lp3-flow" className="lp3-serif lp-reveal text-[clamp(24px,7.2vw,30px)] leading-[1.4]">予約から面談まで</h2>
        <ol className="lp3-ruled lp-reveal mt-6">
          {FLOW.map((s, i) => (
            <li key={s.t} className="flex gap-4 py-4">
              <span className="lp3-serif w-6 shrink-0 text-[24px] leading-none">{i + 1}</span>
              <div><p className="text-[15.5px] font-semibold text-[var(--ink)]">{s.t}</p><p className="mt-1 text-[13.5px] text-[var(--muted)]">{s.d}</p></div>
            </li>
          ))}
        </ol>
      </section>

      {/* ===== よくある質問 ===== */}
      <section className="border-t border-[color:var(--rule)] px-5 py-12" aria-labelledby="lp3-faq">
        <h2 id="lp3-faq" className="lp3-serif lp-reveal text-[clamp(24px,7.2vw,30px)] leading-[1.4]">よくあるご質問</h2>
        <div className="lp3-ruled lp-reveal mt-6">
          {FAQ.map((f) => (
            <details key={f.q} className="group">
              <summary className="flex min-h-[56px] cursor-pointer list-none items-center justify-between gap-3 py-3 text-[15px] font-semibold text-[var(--ink)] [&::-webkit-details-marker]:hidden">
                {f.q}<span aria-hidden className="lp3-serif text-[22px] leading-none text-[var(--muted)] group-open:hidden">＋</span><span aria-hidden className="lp3-serif hidden text-[22px] leading-none text-[var(--muted)] group-open:inline">－</span>
              </summary>
              <p className="pb-4 text-[14.5px] leading-relaxed">{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      {/* ===== 最後：もう一度、空き日時 ===== */}
      <section className="bg-[var(--paper-2)] px-5 pb-12 pt-12" aria-labelledby="lp3-last">
        <h2 id="lp3-last" className="lp3-serif lp-reveal text-[clamp(26px,8vw,34px)] leading-[1.4]">まずは30分、<br />話してみませんか。</h2>
        <p className="lp-reveal mt-3 text-[14.5px]">相談は無料です。話を聞くだけでも大丈夫です。</p>
        <div className="lp-reveal mt-6"><BookingCard slots={slots} onPick={onPick} onMore={onCta} title="空いている日時" /></div>
        <button type="button" onClick={onCta} className="lp3-btn lp3-btn-ink lp-reveal mt-5 w-full text-[16px]">{ADVISOR_CTA}</button>
      </section>
    </div>
  );
}
