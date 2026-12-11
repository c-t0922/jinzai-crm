import { ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * LP③ 面談担当・西島のイラスト入り（2026-12-11 社長指示「反応した人には西島の紹介文を含めて LP を送りたい。
 * 転職ではなくキャリア面談として」「候補Bのデザインを、プロの Web デザイナーが作ったように」）。
 * 12/10 のデザイン案 B（白・ラベンダー・青の多面体・黒の実績帯・似顔絵）を土台に、雑誌のような余白と文字組みで仕上げた。
 * 実績の数字（面談人数・年収 1,000 万円の社員など）は確認できていないので載せない。西島の紹介は LP①② と同じ事実だけ。
 * 予約・電話希望・停止の動きは MobileLp と共通（このコンポーネントは本文だけ）。動きは lp-motion.css の共通の仕組みを使う。
 */
export const ADVISOR_CTA = "無料キャリア面談を予約する";

const iv = (i: number, d?: string) => ({ "--i": i, ...(d ? { "--d": d } : {}) }) as React.CSSProperties;
const en = "[font-family:'Helvetica_Neue',Arial,'Hiragino_Sans',sans-serif]";

const CONCERNS = [
  { t: "頑張っているのに、給料が上がらない", d: "やり方ではなく、仕事の選び方に原因があるのかもしれません。" },
  { t: "今の仕事を続けていいのか、迷っている", d: "続ける・変える、どちらが合うかを一緒に整理します。" },
  { t: "自分の強みが、よく分からない", d: "これまでの経験を、伝わる言葉にしていきます。" },
];
const GAINS = [
  { t: "自分の強みが、言葉になる", d: "やってきたことを整理し、仕事にどう活かせるかをお伝えします。" },
  { t: "キャリアの道すじが見える", d: "今の会社で伸ばす道も含めて、現実的な次の一歩を考えます。" },
  { t: "転職を無理に勧めません", d: "転職するかどうかは、話してから決めて大丈夫です。" },
];
const STEPS = [
  { t: "このページで日時を選ぶ", d: "空いている時間から選ぶだけ。1分で終わります。" },
  { t: "オンラインで30分話す", d: "スマホで参加できます（Google Meet）。" },
  { t: "強みと道すじを持ち帰る", d: "その場で何かを決める必要はありません。" },
];

/** デザイン案 B の青い多面体（飾り）。面ごとに順に組み上がる */
function Facets({ className }: { className?: string }) {
  const f = [
    { p: "250,0 385,115 250,115", c: "#3586ff" }, { p: "250,0 135,115 250,115", c: "#1e76ff" },
    { p: "135,115 385,115 360,136 160,136", c: "#087aff" }, { p: "60,136 265,136 265,410 0,340", c: "#0064ff" },
    { p: "265,136 540,136 540,410 265,410", c: "#0782ff" }, { p: "0,480 70,410 265,410 265,700 0,700", c: "#1e76ff" },
    { p: "265,410 540,410 540,700 265,700", c: "#098aff" },
  ];
  return (
    <svg aria-hidden viewBox="0 0 540 700" className={cn("lp-reveal pointer-events-none", className)} preserveAspectRatio="xMidYMin meet">
      {f.map((x, i) => <polygon key={i} points={x.p} fill={x.c} className="lp-facet" style={iv(i)} />)}
    </svg>
  );
}

const ctaBase = "lp-cta-fx flex h-[60px] w-full items-center justify-between gap-2 whitespace-nowrap rounded-md px-5 text-[clamp(15px,4.5vw,17px)] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2";

export function AdvisorLp({ honor, onCta }: { honor: string | null; onCta: () => void }) {
  return (
    <div className="text-[#0a0a0a]">
      {/* ファーストビュー：問いかけ → 似顔絵と名札 */}
      <section className="relative px-5 pb-6 pt-7" aria-labelledby="lp-title">
        <p className={cn("lp-line text-[11px] font-bold uppercase tracking-[0.22em] text-[var(--accent)]", en)}><span style={iv(0)}>Career Session{honor ? ` — for ${honor}` : ""}</span></p>
        <h1 id="lp-title" aria-label="その頑張り、年収に変えませんか。" className="mt-4 text-[clamp(38px,12.2vw,52px)] font-bold leading-[1.16] tracking-[-0.035em]">
          <span className="lp-line"><span style={iv(1)}>その頑張り、</span></span>
          <span className="lp-line"><span style={iv(2)}><span className="text-[var(--accent)]">年収</span>に</span></span>
          <span className="lp-line"><span style={iv(3)}>変えませんか。</span></span>
        </h1>
        <p className="lp-line mt-5 text-[15px] leading-[1.85] text-[#3a3a3a]"><span style={iv(4)}>面談担当の西島が、あなたの強みとこれからのキャリアを一緒に整理します。転職するかどうかは、話してから決めて大丈夫です。</span></p>
      </section>

      <section className="relative" aria-labelledby="lp-staff">
        <div className="lp-reveal relative mx-5 overflow-hidden rounded-[2px] bg-[#f9f6ee]">
          {/* eslint-disable-next-line @next/next/no-img-element -- 専用ページは軽さ優先で画像の変換サーバーを通さない（public/lp は 1 年キャッシュ） */}
          <img src="/lp/nishijima.v1.webp" width={720} height={567} alt="面談担当・西島のイラスト" className="lp-portrait block h-auto w-full" fetchPriority="high" decoding="async" />
          <span aria-hidden className={cn("absolute right-3 top-3 rounded-full bg-white/90 px-2.5 py-1 text-[10px] font-bold tracking-[0.16em] text-[var(--accent)]", en)}>ADVISOR</span>
        </div>
        <div className="lp-reveal relative z-[1] mx-9 -mt-9 border border-[#e7e7ef] bg-white px-5 py-4 shadow-[0_18px_40px_-24px_rgb(10_30_80/0.45)]" style={iv(0, "120ms")}>
          <p className={cn("text-[10px] font-bold uppercase tracking-[0.2em] text-[#8a8a96]", en)}>Career Advisor</p>
          <h2 id="lp-staff" className="mt-1 flex items-baseline gap-3 text-[24px] font-bold tracking-[-0.02em]">西島<span className="text-[12px] font-medium tracking-normal text-[#555]">面談担当</span></h2>
          <p className="mt-2 border-t border-[#eee] pt-2.5 text-[13px] leading-[1.75] text-[#333]">20代で不動産会社の役員に昇格。男性中心の業界で培った経験から、あなたの強みと適性を直接確認します。</p>
        </div>
      </section>

      {/* 黒の帯：面談の条件（確かな事実だけ） */}
      <section className="mt-10 bg-[#050102] px-5 py-8 text-white" aria-label="面談について">
        <dl className="grid grid-cols-3 divide-x divide-white/15">
          {[["¥0", "相談料"], ["30", "分・オンライン"], ["1:1", "西島が直接"]].map(([k, v], i) => (
            <div key={k} className="lp-reveal px-2 text-center first:pl-0 last:pr-0" style={iv(0, `${i * 90}ms`)}>
              <dt className="sr-only">{v}</dt>
              <dd className={cn("text-[clamp(30px,10vw,40px)] font-bold leading-none tracking-[-0.04em]", en)}>{k}</dd>
              <dd className="mt-2 text-[11px] text-white/70">{v}</dd>
            </div>
          ))}
        </dl>
      </section>

      {/* 西島のことば */}
      <section className="relative overflow-hidden px-5 pb-14 pt-14" aria-label="西島より">
        <span aria-hidden className={cn("lp-parallax pointer-events-none absolute -left-2 -top-6 select-none text-[180px] font-bold leading-none text-[var(--soft)]", en)}>“</span>
        <p className="lp-reveal relative text-[clamp(20px,6.2vw,25px)] font-bold leading-[1.6] tracking-[-0.01em]">
          頑張っているのに報われない。<br />その原因は“努力の仕方”ではなく、<br /><span className="lp-mark px-0.5 text-white">“仕事の選び方”</span>かもしれません。
        </p>
        <p className="lp-reveal relative mt-5 text-[14px] leading-[1.9] text-[#555]" style={iv(0, "120ms")}>あなたの“やってきたこと”を整理して、次に何をすべきかを一緒に考えます。</p>
        <p className="lp-reveal relative mt-5 text-right text-[13px] font-bold" style={iv(0, "200ms")}>— 面談担当　西島</p>
      </section>

      {/* こんな方に */}
      <section className="bg-[var(--soft)] px-5 py-14" aria-labelledby="lp-concerns">
        <p className={cn("text-[11px] font-bold uppercase tracking-[0.22em] text-[var(--accent)]", en)}>For you</p>
        <h2 id="lp-concerns" className="lp-reveal mt-2 text-[clamp(25px,7.8vw,31px)] font-bold leading-[1.4] tracking-[-0.02em]">「今のままで<br />いいのかな」と<br />思っていませんか？</h2>
        <ul className="mt-8 border-t border-[#d9d6f2]">
          {CONCERNS.map((c, i) => (
            <li key={c.t} className="lp-reveal grid grid-cols-[44px_1fr] gap-3 border-b border-[#d9d6f2] py-5" style={iv(0, `${i * 80}ms`)}>
              <span className={cn("pt-0.5 text-[13px] font-bold text-[var(--accent)]", en)}>0{i + 1}</span>
              <div>
                <h3 className="text-[16px] font-bold leading-snug">{c.t}</h3>
                <p className="mt-1.5 text-[13.5px] leading-[1.8] text-[#555]">{c.d}</p>
              </div>
            </li>
          ))}
        </ul>
      </section>

      {/* 持ち帰れるもの */}
      <section className="px-5 py-14" aria-labelledby="lp-gains">
        <p className={cn("text-[11px] font-bold uppercase tracking-[0.22em] text-[var(--accent)]", en)}>What you get</p>
        <h2 id="lp-gains" className="lp-reveal mt-2 text-[clamp(25px,7.8vw,31px)] font-bold leading-[1.4] tracking-[-0.02em]">キャリア面談で<br />持ち帰れるもの</h2>
        <ol className="mt-8 space-y-3">
          {GAINS.map((g, i) => (
            <li key={g.t} className="lp-reveal relative overflow-hidden rounded-[4px] border border-[#e7e7ef] bg-white p-5 pl-[72px]" style={iv(0, `${i * 90}ms`)}>
              <span aria-hidden className={cn("absolute left-5 top-4 text-[34px] font-bold leading-none tracking-[-0.05em] text-[var(--accent)]", en)}>{i + 1}</span>
              <h3 className="text-[16px] font-bold leading-snug">{g.t}</h3>
              <p className="mt-1.5 text-[13.5px] leading-[1.8] text-[#555]">{g.d}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* 流れ */}
      <section className="bg-[var(--soft)] px-5 py-14" aria-labelledby="lp-steps">
        <p className={cn("text-[11px] font-bold uppercase tracking-[0.22em] text-[var(--accent)]", en)}>Flow</p>
        <h2 id="lp-steps" className="lp-reveal mt-2 text-[clamp(25px,7.8vw,31px)] font-bold leading-[1.4] tracking-[-0.02em]">面談までの流れ</h2>
        <ol className="relative mt-8 ml-[7px] border-l-2 border-[#cfd9ff]">
          {STEPS.map((s, i) => (
            <li key={s.t} className="lp-reveal relative pb-7 pl-7 last:pb-0" style={iv(0, `${i * 110}ms`)}>
              <span aria-hidden className="absolute -left-[9px] top-1 size-4 rounded-full border-[3px] border-[var(--soft)] bg-[var(--accent)]" />
              <p className={cn("text-[11px] font-bold tracking-[0.18em] text-[#7a7a86]", en)}>STEP {i + 1}</p>
              <h3 className="mt-1 text-[16px] font-bold">{s.t}</h3>
              <p className="mt-1 text-[13.5px] leading-[1.8] text-[#555]">{s.d}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* 締め：青の面に多面体 */}
      <section data-anim className="relative overflow-hidden bg-[var(--accent)] px-5 pb-10 pt-14 text-white" aria-labelledby="lp-last">
        <Facets className="absolute -right-24 -top-2 w-[300px] opacity-25 mix-blend-screen" />
        <p className={cn("relative text-[11px] font-bold uppercase tracking-[0.22em] text-white/75", en)}>Free career session</p>
        <h2 id="lp-last" className="lp-reveal relative mt-2 text-[clamp(28px,8.8vw,36px)] font-bold leading-[1.35] tracking-[-0.03em]">まずは30分、<br />話してみませんか。</h2>
        <p className="lp-reveal relative mt-3 text-[14px] leading-[1.8] text-white/85" style={iv(0, "100ms")}>ご相談は無料です。お話を聞くだけでも大丈夫です。</p>
        <button type="button" onClick={onCta} className={cn(ctaBase, "lp-reveal relative mt-7 bg-white text-[var(--accent)] focus-visible:ring-white focus-visible:ring-offset-[var(--accent)]")} style={iv(0, "180ms")}>
          {ADVISOR_CTA}<ArrowRight className="size-5 shrink-0" aria-hidden />
        </button>
      </section>
      <p aria-hidden className={cn("select-none overflow-hidden whitespace-nowrap px-3 pt-6 text-[clamp(64px,22vw,96px)] font-bold leading-[0.8] tracking-[-0.06em] text-[#f1f1f4]", en)}>IEGAO</p>
    </div>
  );
}
