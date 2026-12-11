"use client";
import { Suspense, use } from "react";
import type { Day } from "./lp-mobile";

/**
 * LP③ 面談担当・西島の紹介入り（2026-12-11 社長指示）。
 *  - 反応した人に、西島の紹介入りで「転職ではなくキャリア面談」として案内するページ
 *  - 社長の基準：「TOP で離脱しない」「予約は必ず追従」「落ち着き・安心感」「AI 感をなくす」「最高峰・大手がマネしたくなる」「動きと視線の流れ、ただし重くしない」
 *
 * 設計（一流の製品ページの作法。.claude/skills/frontend-design の手順で見直し済み）
 *  - 主役は「本物の予約画面」。最初の画面に、西島の顔と次の空き時間が入った予約ウィジェットを置く（飾りの絵ではなく、押せる実物）
 *  - 色は明るい灰と白、文字は黒、操作できる所だけ青（押せる所が一目で分かる）。ほかの色は使わない
 *  - 文字は太い角ゴシック（Noto Sans JP 800、使う字だけ）を大きく。本文は端末の文字
 *  - 1 画面に 1 つのことだけ。中央揃えは最初の画面だけ、あとは左揃え
 *  - 動き：読み込み時に 1 回（見出し → ウィジェットが上がる → 空き時間が順に並ぶ → 最短が 1 回だけ光る）。
 *    スクロールでは（CSS のスクロール連動。対応していない端末は最初から全部見える）：黒い面が角丸から画面いっぱいに広がる、
 *    見出しが寄ってくる、「30分で分かること」は読んでいる行だけ濃くなる、「西島」の大きな名前が横から入る、手順の線が伸びる、最後のボタンに光が走る
 *    値は .claude/skills/better-motion（段差 80〜100ms、ぼかし 4px・12px、押すと 0.96）
 *    JS なし・transform/opacity/color のみ。動きを減らす設定では止める
 *  - 人物の絵・写真は使わない（2026-12-11 社長「イラストはやめる、ほかで AI 感をなくしてインパクトを」）。名前を大きな文字で見せ、途中の黒い面で強弱をつける
 *  - 実績の数字・お客様の声は確認できていないので載せない。西島の紹介は LP①② と同じ事実だけ
 */
export const ADVISOR_CTA = "無料キャリア面談を予約する";

/** 配色（MobileLp の予約画面もこの変数を使う） */
export const LP3_PALETTE = {
  "--canvas": "#F5F5F7", "--paper": "#FFFFFF", "--ink": "#1D1D1F", "--ink-2": "#424245", "--muted": "#6E6E73", "--faint": "#C7C7CC",
  "--blue": "#0066CC", "--blue-2": "#0055AA", "--blue-soft": "#E8F1FB", "--rule": "#D2D2D7",
  "--focus": "#0066CC", "--glow": "#0066CC73", "--sheen": "#FFFFFF59",
  "--shadow-widget": "0 0 0 1px #0000000a, 0 2px 4px #0000000a, 0 24px 48px -24px #00000038",
  "--bg": "#F5F5F7", "--fg": "#1D1D1F", "--line": "#D2D2D7", "--soft": "#E8F1FB", "--sheet": "#FFFFFF",
  "--accent": "#0066CC", "--accent-fg": "#FFFFFF",
  "--head": "'LP Gothic', 'Hiragino Sans', 'Noto Sans JP', sans-serif",
} as React.CSSProperties;

const WD = ["日", "月", "火", "水", "木", "金", "土"];
const jst = (iso: string) => new Date(new Date(iso).getTime() + 9 * 3600_000);
const hm = (iso: string) => { const t = jst(iso); return `${t.getUTCHours()}:${String(t.getUTCMinutes()).padStart(2, "0")}`; };
const md = (iso: string) => { const t = jst(iso); return { m: t.getUTCMonth() + 1, d: t.getUTCDate(), w: WD[t.getUTCDay()] }; };
const vars = (o: Record<string, string | number>) => o as React.CSSProperties;
/** 日本語の見出しを文節で折り返す：「|」で区切った文節を、途中で折れない塊にする（iPhone の Safari でも効く） */
function Ph({ t }: { t: string }) {
  return <>{t.split("|").map((x, i) => <span key={i} className="inline-block">{x}</span>)}</>;
}

/** 空いている日を早い順に n 日、それぞれ早い時間を k 個まで */
function nextDays(all: Day[], n: number, k: number) {
  return all.filter((x) => x.slots.some((s) => s.ok)).slice(0, n).map((x) => ({ date: x.date, slots: x.slots.filter((s) => s.ok).slice(0, k).map((s) => s.at) }));
}

/** 予約ウィジェットの中身：日ごとに空き時間のボタン。押すとその日時を選んだ予約画面が開く */
function Slots({ slots, onPick, onMore, days }: { slots: Promise<Day[]>; onPick: (at: string) => void; onMore: () => void; days: number }) {
  const list = nextDays(use(slots), days, 3);
  if (list.length === 0) {
    return <p className="py-4 text-[15px] text-[var(--ink-2)]">ただいま空きを調整しています。<button type="button" onClick={onMore} className="font-semibold text-[var(--blue)]">電話での相談を申し込む</button></p>;
  }
  let n = 0;
  return (
    <div className="space-y-4" data-testid="lp3-quick-slots">
      {list.map((day) => {
        const p = md(day.slots[0]);
        return (
          <div key={day.date}>
            <p className="text-[13px] font-semibold text-[var(--muted)]">{p.m}月{p.d}日（{p.w}）</p>
            <div className="mt-2 grid grid-cols-3 gap-2">
              {day.slots.map((at) => {
                const i = n++;
                return (
                  <button key={at} type="button" onClick={() => onPick(at)} aria-label={`${p.m}月${p.d}日（${p.w}）${hm(at)}で予約する`}
                    className={i === 0 ? "lp3-slot lp3-slot-first" : "lp3-slot"} style={vars({ "--i": i })}>{hm(at)}</button>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
function SlotsFallback({ days }: { days: number }) {
  return <div role="status" aria-label="空いている日時を確認しています" className="space-y-4">{Array.from({ length: days }, (_, i) => <div key={i} className="h-[66px] animate-pulse rounded-[12px] bg-[var(--canvas)] motion-reduce:animate-none" />)}</div>;
}
/** 画面下の固定ボタン用：一番早い空き */
export function FirstSlotLabel({ slots }: { slots: Promise<Day[]> }) {
  const first = nextDays(use(slots), 1, 1)[0]?.slots[0];
  if (!first) return <>電話での相談も受け付けています</>;
  const p = md(first);
  return <>いちばん早い空き {p.m}月{p.d}日（{p.w}）{hm(first)}</>;
}

/** 予約ウィジェット（西島の顔・名前・空き時間）。ページの主役 */
function Widget({ slots, onPick, onMore, days, rise }: { slots: Promise<Day[]>; onPick: (at: string) => void; onMore: () => void; days: number; rise?: boolean }) {
  return (
    <div className={rise ? "lp3-widget lp3-rise" : "lp3-widget"}>
      <div className="flex items-center gap-3 border-b border-[color:var(--rule)] pb-4">
        <span aria-hidden className="lp3-head grid size-12 shrink-0 place-items-center rounded-full bg-[var(--ink)] text-[20px] text-[var(--paper)]!">西</span>
        <div className="min-w-0">
          <p className="text-[16px] font-bold text-[var(--ink)]">西島との面談</p>
          <p className="text-[13px] text-[var(--muted)]">オンラインで30分。無料です。</p>
        </div>
      </div>
      <div className="pt-4">
        <Suspense fallback={<SlotsFallback days={days} />}><Slots slots={slots} onPick={onPick} onMore={onMore} days={days} /></Suspense>
      </div>
      <button type="button" onClick={onMore} className="mt-4 min-h-11 text-[15px] font-semibold text-[var(--blue)]">ほかの日時を見る</button>
    </div>
  );
}

const LEARN = ["あなたの仕事の、|どこが|評価されているか。", "今の年収は、|相場と比べて|高いか|低いか。", "今の会社で|伸ばすか、|外に出るか。"];
const FLOW = [
  { t: "空いている時間を押す", d: "お名前を確かめるだけで予約できます。" },
  { t: "スマホで30分話す", d: "Google Meet を使います。顔を出さなくても大丈夫です。" },
  { t: "持ち帰って考える", d: "その場で何かを決める必要はありません。" },
];
const FAQ = [
  { q: "費用はかかりますか", a: "かかりません。相談は無料です。" },
  { q: "転職するつもりがなくても大丈夫ですか", a: "大丈夫です。今の会社で伸ばす道も含めて、一緒に考えます。" },
  { q: "準備は必要ですか", a: "特に必要ありません。スマホがあれば参加できます。" },
  { q: "転職を勧められませんか", a: "無理に勧めることはありません。決めるのは、話してからで大丈夫です。" },
];

export function AdvisorLp({ honor, senderName, slots, onCta, onPick }: { honor: string | null; senderName: string; slots: Promise<Day[]>; onCta: () => void; onPick: (at: string) => void }) {
  return (
    <div className="lp3 bg-[var(--canvas)] text-[var(--ink-2)]">
      {/* ===== 1. 最初の画面：見出し → 予約ウィジェット ===== */}
      <section className="px-5 pb-14 pt-8 text-center" aria-labelledby="lp-title">
        <p className="text-[13px] text-[var(--muted)]"><span className="font-semibold text-[var(--ink)]" data-testid="lp-name">{honor ? `${honor}へ` : "あなたへ"}</span>　{senderName}より</p>
        <h1 id="lp-title" className="lp3-head mt-5 text-[clamp(38px,11vw,56px)] leading-[1.2]">
          <span className="block"><span className="lp3-word" style={vars({ "--i": 0 })}>その</span><span className="lp3-word" style={vars({ "--i": 1 })}>頑張りを、</span></span>
          <span className="block"><span className="lp3-word lp3-word-key" style={vars({ "--i": 2 })}>年収に。</span></span>
        </h1>
        <p className="lp3-line mx-auto mt-4 max-w-[22em] text-[16px] leading-[1.8]" style={vars({ "--i": 3 })}><Ph t="面談担当の西島が|30分、|あなたの強みと|これからを|一緒に|整理します。" /></p>
        <div className="mx-auto mt-8 max-w-[420px] text-left"><Widget slots={slots} onPick={onPick} onMore={onCta} days={2} rise /></div>
      </section>

      {/* ===== 2. ひとこと ===== */}
      <section className="lp3-dark bg-[var(--ink)] px-5 py-20" aria-labelledby="lp3-not">
        <h2 id="lp3-not" className="lp3-zoom lp3-head text-[clamp(32px,9.6vw,44px)] leading-[1.3] text-[var(--paper)]!"><Ph t="転職を、|すすめない|面談です。" /></h2>
        <p className="lp3-reveal mt-6 max-w-[30em] text-[16px] leading-[1.85] text-[var(--faint)]"><Ph t="頑張っているのに|給料が|上がらない。|今の仕事を|続けていいのか|迷っている。|決めるのは、|話してからで|大丈夫です。" /></p>
      </section>

      {/* ===== 3. 30分で分かること（読んでいる行だけ濃くなる） ===== */}
      <section className="bg-[var(--paper)] px-5 py-16" aria-labelledby="lp3-learn">
        <h2 id="lp3-learn" className="text-[15px] font-semibold text-[var(--muted)]">30分で分かること</h2>
        <ul className="mt-4 space-y-5">
          {LEARN.map((t) => <li key={t} className="lp3-head lp3-scrub text-[clamp(21px,6vw,26px)] leading-[1.5]"><Ph t={t} /></li>)}
        </ul>
      </section>

      {/* ===== 4. 西島 ===== */}
      <section className="px-5 py-16" aria-labelledby="lp3-advisor">
        <p aria-hidden className="lp3-slide lp3-head text-[clamp(96px,34vw,150px)] leading-[0.95] tracking-[-0.03em]">西島</p>
        <p className="mt-3 text-[14px] text-[var(--muted)]">IEGAO 人材事業 面談担当</p>
        <h2 id="lp3-advisor" className="lp3-reveal lp3-head mt-8 text-[clamp(28px,8vw,36px)] leading-[1.35]"><Ph t="お話しするのは、|西島です。" /></h2>
        <p className="mt-5 text-[16px] leading-[1.85]"><Ph t="20代で|不動産会社の|役員に昇格。|男性中心の|業界で、|成果を|出してきました。|あなたの強みと|適性を、|直接|お話ししながら|確かめます。" /></p>
      </section>

      {/* ===== 5. 予約から面談まで（順番があるので番号つき） ===== */}
      <section className="bg-[var(--paper)] px-5 py-16" aria-labelledby="lp3-flow">
        <h2 id="lp3-flow" className="lp3-head text-[clamp(28px,8vw,36px)] leading-[1.35]"><Ph t="予約は、|1分で|終わります。" /></h2>
        <ol className="lp3-steps relative mt-8 space-y-7">
          {FLOW.map((s, i) => (
            <li key={s.t} className="lp3-reveal relative grid grid-cols-[2.25rem_minmax(0,1fr)] items-start gap-4">
              <span className="lp3-head relative z-[1] grid size-9 place-items-center rounded-full bg-[var(--ink)] text-[17px] leading-none text-[var(--paper)]!">{i + 1}</span>
              <div><p className="text-[17px] font-bold text-[var(--ink)]">{s.t}</p><p className="mt-1 text-[15px] leading-relaxed text-[var(--muted)]">{s.d}</p></div>
            </li>
          ))}
        </ol>
      </section>

      {/* ===== 6. よくある質問 ===== */}
      <section className="px-5 py-16" aria-labelledby="lp3-faq">
        <h2 id="lp3-faq" className="lp3-head text-[clamp(28px,8vw,36px)]">よくある質問</h2>
        <div className="mt-7 border-t border-[color:var(--rule)]">
          {FAQ.map((f) => (
            <details key={f.q} className="border-b border-[color:var(--rule)]">
              <summary className="flex min-h-[60px] cursor-pointer list-none items-center justify-between gap-3 py-4 text-[16px] font-semibold text-[var(--ink)] [&::-webkit-details-marker]:hidden">
                {f.q}<span aria-hidden className="lp3-plus" />
              </summary>
              <p className="pb-5 text-[15px] leading-relaxed">{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      {/* ===== 7. 最後：もう一度ウィジェット ===== */}
      <section className="bg-[var(--paper)] px-5 pb-14 pt-16 text-center" aria-labelledby="lp3-last">
        <h2 id="lp3-last" className="lp3-zoom lp3-head text-[clamp(28px,8.4vw,38px)] leading-[1.35]"><Ph t="まずは|30分、|話して|みませんか。" /></h2>
        <p className="mt-4 text-[16px]"><Ph t="相談は|無料です。|話を|聞くだけでも|大丈夫です。" /></p>
        <div className="lp3-reveal mx-auto mt-8 max-w-[420px] text-left"><Widget slots={slots} onPick={onPick} onMore={onCta} days={3} /></div>
        <button type="button" onClick={onCta} className="lp3-cta lp3-shine mx-auto mt-6 w-full max-w-[420px] text-[17px]">{ADVISOR_CTA}</button>
      </section>
    </div>
  );
}
