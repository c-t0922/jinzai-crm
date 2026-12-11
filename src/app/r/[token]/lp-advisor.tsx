"use client";
import { Suspense, use } from "react";
import type { Day } from "./lp-mobile";

/**
 * LP③ 面談担当・西島のイラスト入り（2026-12-11 社長指示）。
 *  - 反応した人に、西島の紹介入りで「転職ではなくキャリア面談」として案内するページ
 *  - 「TOP で離脱しない」「面談予約は必ず追従」「落ち着き・安心感」「AI 感は完全に直す」「動きと視線の流れ、ただし重くしない」
 *
 * 設計（.claude/skills/frontend-design の手順どおり、2026-12-11）
 *  - 題材：西島との 30 分のキャリア面談。読む人は SMS から来た働く人。ページの仕事は「予約」
 *  - 主役：西島の空き状況を、日本の予約表でおなじみの「○×の表」で見せる（題材の言葉で作る）
 *  - 色：薄い空色の地（白群）、藍墨の文字、御納戸（青緑）の○とボタン、最短の○にだけ梔子色の蛍光ペン
 *    （生成り＋明朝、黒地＋蛍光色、新聞風の細い罫線、同じ角丸カードの並び、は使わない）
 *  - 書体：見出しと表の数字は丸ゴシック（Zen Maru Gothic 700、使う字だけ）、本文は端末のゴシック
 *  - 視線：右上の西島 → 左の見出し → ○×表 → 蛍光ペンの最短の○ → 画面下の予約ボタン（Z の流れ）
 *  - 動き：読み込み時の 1 回だけ（見出し → ○が時間順に灯る → 最短に線が引かれる → ボタンが上がる）。CSS だけ・transform と opacity のみ
 *  - 実績の数字・お客様の声は確認できていないので載せない。西島の紹介は LP①② と同じ事実だけ
 */
export const ADVISOR_CTA = "無料キャリア面談を予約する";

/** 配色（MobileLp の予約画面もこの変数を使う） */
export const LP3_PALETTE = {
  "--mist": "#EAF1F3", "--paper": "#FFFFFF", "--ink": "#22303A", "--ink-2": "#44525C", "--muted": "#66747D",
  "--teal": "#2E6670", "--teal-2": "#24535B", "--teal-soft": "#DCEBEC", "--rule": "#C9D7DA", "--marker": "#F2C75C", "--busy": "#B8C3C7",
  "--focus": "#2E6670",
  "--bg": "#EAF1F3", "--fg": "#22303A", "--line": "#C9D7DA", "--soft": "#DCEBEC", "--sheet": "#FFFFFF",
  "--accent": "#2E6670", "--accent-fg": "#FFFFFF",
  "--head": "'LP Maru', 'Hiragino Maru Gothic ProN', 'Hiragino Sans', sans-serif",
} as React.CSSProperties;

const WD = ["日", "月", "火", "水", "木", "金", "土"];
const jst = (iso: string) => new Date(new Date(iso).getTime() + 9 * 3600_000);
const hm = (iso: string) => { const t = jst(iso); return `${t.getUTCHours()}:${String(t.getUTCMinutes()).padStart(2, "0")}`; };
const md = (iso: string) => { const t = jst(iso); return { m: t.getUTCMonth() + 1, d: t.getUTCDate(), w: WD[t.getUTCDay()] }; };
const mins = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };

type Chart = { days: { date: string; label: { m: number; d: number; w: string } }[]; rows: { time: string; cells: ({ at: string; ok: boolean } | null)[] }[]; first: string | null };
/** 空きのある日を早い順に 3 日、空きのある時間を早い順に rows 行。表の外の時間は null */
function buildChart(all: Day[], rows: number): Chart {
  const days = all.filter((x) => x.slots.some((s) => s.ok)).slice(0, 3);
  const times = [...new Set(days.flatMap((x) => x.slots.filter((s) => s.ok).map((s) => hm(s.at))))].sort((a, b) => mins(a) - mins(b)).slice(0, rows);
  const first = days[0]?.slots.find((s) => s.ok)?.at ?? null;
  return {
    days: days.map((x) => ({ date: x.date, label: md(x.slots[0].at) })),
    rows: times.map((time) => ({ time, cells: days.map((x) => x.slots.find((s) => hm(s.at) === time) ?? null) })),
    first,
  };
}

/** ○×の予約表。○を押すと、その日時を選んだ予約画面が開く */
function SlotChart({ slots, onPick, onMore, rows }: { slots: Promise<Day[]>; onPick: (at: string) => void; onMore: () => void; rows: number }) {
  const c = buildChart(use(slots), rows);
  if (c.days.length === 0) {
    return <p className="px-1 py-5 text-[14px] text-[var(--ink-2)]">ただいま空きを調整しています。<button type="button" onClick={onMore} className="font-bold text-[var(--teal)] underline underline-offset-4">電話での相談を申し込む</button></p>;
  }
  let n = 0;
  return (
    <table className="lp3-chart w-full table-fixed border-collapse text-center" data-testid="lp3-quick-slots">
      <caption className="sr-only">西島の空いている日時。○を押すと予約できます</caption>
      <thead>
        <tr>
          <th scope="col" className="w-[3.6em]"><span className="sr-only">時間</span></th>
          {c.days.map((x) => (
            <th key={x.date} scope="col" className="pb-2 align-bottom font-normal">
              <span className="lp3-maru block text-[19px] leading-none tabular-nums text-[var(--ink)]">{x.label.m}/{x.label.d}</span>
              <span className="mt-1 block text-[12px] text-[var(--muted)]">{x.label.w}曜</span>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {c.rows.map((r) => (
          <tr key={r.time} className="border-t border-[color:var(--rule)]">
            <th scope="row" className="lp3-maru py-1 text-left text-[15px] tabular-nums text-[var(--ink-2)]">{r.time}</th>
            {r.cells.map((s, i) => {
              const day = c.days[i].label;
              if (!s) return <td key={i} className="py-1"><span className="sr-only">受付時間外</span></td>;
              if (!s.ok) return <td key={i} className="py-1"><span aria-hidden className="lp3-maru text-[17px] text-[var(--busy)]">×</span><span className="sr-only">予約済み</span></td>;
              const isFirst = s.at === c.first;
              return (
                <td key={i} className="py-1">
                  <button type="button" onClick={() => onPick(s.at)} aria-label={`${day.m}月${day.d}日（${day.w}）${r.time}で予約する${isFirst ? "（いちばん早い空き）" : ""}`}
                    className={isFirst ? "lp3-o lp3-o-first" : "lp3-o"} style={{ "--i": n++ } as React.CSSProperties}>
                    <span aria-hidden className="lp3-o-ring" />
                  </button>
                </td>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
function ChartFallback() {
  return <div role="status" aria-label="空いている日時を確認しています" className="h-[214px] animate-pulse rounded-[10px] bg-[var(--mist)] motion-reduce:animate-none" />;
}
/** 画面下の固定ボタン用：一番早い空き（例「いちばん早い空き 12/14（月）10:00」） */
export function FirstSlotLabel({ slots }: { slots: Promise<Day[]> }) {
  const first = buildChart(use(slots), 1).first;
  if (!first) return <>電話での相談も受け付けています</>;
  const p = md(first);
  return <>いちばん早い空き {p.m}/{p.d}（{p.w}）{hm(first)}</>;
}

/** 予約表の紙。表の下に「ほかの日時」 */
function ChartSheet({ slots, onPick, onMore, rows }: { slots: Promise<Day[]>; onPick: (at: string) => void; onMore: () => void; rows: number }) {
  return (
    <div className="lp3-sheet">
      <div className="flex items-end justify-between gap-3 pb-3">
        <p className="lp3-maru text-[17px] text-[var(--ink)]">西島の空き</p>
        <p className="text-[12px] text-[var(--muted)]">○を押すと予約できます</p>
      </div>
      <Suspense fallback={<ChartFallback />}><SlotChart slots={slots} onPick={onPick} onMore={onMore} rows={rows} /></Suspense>
      <button type="button" onClick={onMore} className="mt-2 min-h-11 text-[14px] font-bold text-[var(--teal)] underline decoration-1 underline-offset-[5px]">ほかの日時を見る</button>
    </div>
  );
}

const TALK = ["これまでの仕事で、評価されてきたこと", "今の年収が、相場と比べてどうか", "今の会社で伸ばす道と、外に出る道"];
const FLOW = [
  { when: "いま", t: "このページで日時を選ぶ", d: "○を押して、お名前を確かめるだけです。" },
  { when: "当日", t: "スマホで30分お話しする", d: "Google Meet を使います。顔を出さなくても大丈夫です。" },
  { when: "そのあと", t: "ゆっくり考える", d: "その場で何かを決める必要はありません。" },
];
const FAQ = [
  { q: "費用はかかりますか", a: "かかりません。相談は無料です。" },
  { q: "転職するつもりがなくても大丈夫ですか", a: "大丈夫です。今の会社で伸ばす道も含めて、一緒に考えます。" },
  { q: "準備は必要ですか", a: "特に必要ありません。スマホがあれば参加できます。" },
  { q: "転職を勧められませんか", a: "無理に勧めることはありません。決めるのは、話してからで大丈夫です。" },
];

export function AdvisorLp({ honor, senderName, slots, onCta, onPick }: { honor: string | null; senderName: string; slots: Promise<Day[]>; onCta: () => void; onPick: (at: string) => void }) {
  return (
    <div className="lp3 bg-[var(--mist)] text-[var(--ink-2)]">
      {/* ===== 最初の画面：西島 → 見出し → ○×表（下に固定の予約ボタン） ===== */}
      <section className="px-5 pb-10 pt-4" aria-labelledby="lp-title">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 pt-1 text-[12.5px] leading-relaxed">
            <p className="truncate text-[var(--muted)]">{senderName}</p>
            <p className="text-[var(--ink)]" data-testid="lp-name">{honor ? `${honor}へ` : "あなたへ"}</p>
          </div>
          <figure className="lp3-face shrink-0">
            {/* eslint-disable-next-line @next/next/no-img-element -- 先読み済みの静的画像（約27KB） */}
            <img src="/lp/nishijima.v1.webp" alt="面談担当の西島" width={720} height={567} fetchPriority="high" className="block size-[92px] rounded-[18px] object-cover object-[58%_18%]" />
            <figcaption className="mt-1 text-center text-[11.5px] text-[var(--ink-2)]">面談担当 西島</figcaption>
          </figure>
        </div>
        <h1 id="lp-title" className="lp3-maru -mt-5 text-[clamp(31px,9.4vw,42px)] leading-[1.32] text-[var(--ink)]">
          <span className="lp3-line" style={{ "--i": 0 } as React.CSSProperties}>その頑張り、</span>
          <span className="lp3-line" style={{ "--i": 1 } as React.CSSProperties}>年収に</span>
          <span className="lp3-line" style={{ "--i": 2 } as React.CSSProperties}>変えませんか。</span>
        </h1>
        <p className="mt-4 max-w-[30em] text-[15px] leading-[1.8]">西島が30分、あなたの強みとこれからを一緒に整理します。転職するかどうかは、話してから決めて大丈夫です。</p>
        <div className="mt-6"><ChartSheet slots={slots} onPick={onPick} onMore={onCta} rows={4} /></div>
      </section>

      {/* ===== 30分で話すこと ===== */}
      <section className="bg-[var(--paper)] px-5 py-12" aria-labelledby="lp3-talk">
        <h2 id="lp3-talk" className="lp3-maru text-[clamp(23px,6.8vw,28px)] leading-[1.45] text-[var(--ink)]">転職をすすめる面談では<br />ありません。</h2>
        <p className="mt-4 text-[15px] leading-[1.85]">頑張っているのに給料が上がらない。今の仕事を続けていいのか迷っている。そんなときに、30分でこんな話をします。</p>
        <ul className="mt-6 space-y-3">
          {TALK.map((t) => (
            <li key={t} className="flex items-start gap-3 text-[15.5px] font-bold leading-snug text-[var(--ink)]">
              <span aria-hidden className="lp3-maru mt-[1px] text-[17px] leading-none text-[var(--teal)]">○</span>{t}
            </li>
          ))}
        </ul>
      </section>

      {/* ===== 西島の紹介 ===== */}
      <section className="px-5 py-12" aria-labelledby="lp3-advisor">
        <div className="grid grid-cols-[38%_minmax(0,1fr)] items-center gap-5">
          {/* eslint-disable-next-line @next/next/no-img-element -- 先読み済みの静的画像 */}
          <img src="/lp/nishijima.v1.webp" alt="" width={720} height={567} loading="lazy" className="aspect-[4/5] w-full rounded-[22px] object-cover object-[55%_15%]" />
          <div>
            <h2 id="lp3-advisor" className="lp3-maru text-[clamp(22px,6.4vw,27px)] leading-[1.4] text-[var(--ink)]">お話しするのは<br />西島です</h2>
            <p className="mt-2 text-[13px] text-[var(--muted)]">IEGAO 人材事業 面談担当</p>
          </div>
        </div>
        <p className="mt-6 text-[15px] leading-[1.85]">20代で不動産会社の役員に昇格。男性中心の業界で、成果を出してきました。あなたの強みと適性を、直接お話ししながら確かめます。</p>
      </section>

      {/* ===== 予約から面談まで（順番があるので時系列で） ===== */}
      <section className="bg-[var(--paper)] px-5 py-12" aria-labelledby="lp3-flow">
        <h2 id="lp3-flow" className="lp3-maru text-[clamp(22px,6.4vw,27px)] text-[var(--ink)]">予約から面談まで</h2>
        <ol className="lp3-flow mt-6">
          {FLOW.map((s) => (
            <li key={s.t} className="relative pb-6 pl-[4.6em] last:pb-0">
              <span className="lp3-maru absolute left-0 top-0 text-[14px] text-[var(--teal)]">{s.when}</span>
              <p className="text-[15.5px] font-bold text-[var(--ink)]">{s.t}</p>
              <p className="mt-1 text-[14px] leading-relaxed text-[var(--muted)]">{s.d}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* ===== よくある質問 ===== */}
      <section className="px-5 py-12" aria-labelledby="lp3-faq">
        <h2 id="lp3-faq" className="lp3-maru text-[clamp(22px,6.4vw,27px)] text-[var(--ink)]">よくある質問</h2>
        <div className="mt-5 space-y-2">
          {FAQ.map((f) => (
            <details key={f.q} className="group rounded-[10px] bg-[var(--paper)]">
              <summary className="flex min-h-[56px] cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-[15px] font-bold text-[var(--ink)] [&::-webkit-details-marker]:hidden">
                {f.q}<span aria-hidden className="lp3-plus" />
              </summary>
              <p className="px-4 pb-4 text-[14.5px] leading-relaxed">{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      {/* ===== 最後：もう一度、○×表 ===== */}
      <section className="bg-[var(--paper)] px-5 pb-12 pt-12" aria-labelledby="lp3-last">
        <h2 id="lp3-last" className="lp3-maru text-[clamp(25px,7.6vw,32px)] leading-[1.4] text-[var(--ink)]">まずは30分、<br />話してみませんか。</h2>
        <p className="mt-3 text-[15px]">相談は無料です。話を聞くだけでも大丈夫です。</p>
        <div className="mt-6"><ChartSheet slots={slots} onPick={onPick} onMore={onCta} rows={6} /></div>
        <button type="button" onClick={onCta} className="lp3-cta mt-6 w-full text-[16.5px]">{ADVISOR_CTA}</button>
      </section>
    </div>
  );
}
