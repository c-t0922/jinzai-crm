import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { fmtNum, fmtPct, ratio } from "@/lib/format";
import { RUN_ISSUE_LABEL } from "@/lib/scout";

export type PatternStat = {
  templateId: string | null; label: string; sent: number; failed: number; skipped: number; queued: number; lp: number; lpMulti: number;
  replies: number; optOut: number; called: number; connected: number; voicemail: number; appointments: number; interviews: number;
};
export type RunStat = {
  runId: string; date: string; status: string; testMode: boolean; planned: number; carriedIn: number; issue: string | null;
  startedAt: string | null; finishedAt: string | null; patterns: PatternStat[];
};

const KEYS = ["sent", "failed", "skipped", "queued", "lp", "lpMulti", "replies", "optOut", "called", "connected", "voicemail", "appointments", "interviews"] as const;
export function sumPatterns(ps: PatternStat[]): Omit<PatternStat, "templateId" | "label"> {
  const z = Object.fromEntries(KEYS.map((k) => [k, 0])) as Record<(typeof KEYS)[number], number>;
  for (const p of ps) for (const k of KEYS) z[k] += p[k];
  return z;
}

const STATUS: Record<string, { label: string; tone: "blue" | "emerald" | "amber" | "slate" | "rose" }> = {
  sending: { label: "配信中", tone: "blue" }, done: { label: "完了", tone: "emerald" }, incomplete: { label: "送りきれず", tone: "amber" },
  stopped: { label: "停止", tone: "rose" }, skipped: { label: "配信なし", tone: "slate" },
};

function Rate({ n, d }: { n: number; d: number }) {
  return <span className="tabular">{fmtNum(n)}<span className="ml-1 text-[11px] text-slate-500">{fmtPct(ratio(n, d))}</span></span>;
}

/**
 * 配信日別の成果（指示書 21 章）。結果は「その日に送った人」が送信後に起こした行動だけを数える。
 * 率の分母：LP・返信・停止＝送信数、接続＝架電した人、アポ＝接続した人。分母 0 は「未計測」。
 */
export function RunStatsTable({ runs, segmentsPerSms, unitPrice }: { runs: RunStat[]; segmentsPerSms: number; unitPrice: number }) {
  if (!runs.length) return <p className="py-6 text-center text-sm text-slate-500">まだ配信の記録がありません。</p>;
  return (
    <div className="overflow-x-auto">
      <Table data-testid="scout-run-stats">
        <THead>
          <TR>
            <TH>配信日</TH><TH>状態</TH><TH className="text-right">予定</TH><TH className="text-right">送信</TH><TH className="text-right">失敗</TH>
            <TH className="text-right" title="LPを見た人 ÷ 送信">LPを見た人</TH><TH className="text-right" title="返信 ÷ 送信">返信</TH><TH className="text-right" title="配信停止 ÷ 送信">停止</TH>
            <TH className="text-right">架電</TH><TH className="text-right" title="接続 ÷ 架電した人">接続</TH><TH className="text-right" title="アポ ÷ 接続">アポ</TH><TH className="text-right">面談実施</TH>
            <TH className="text-right" title="送信 × 1人あたりの通数 × 単価（目安）">費用（目安）</TH>
          </TR>
        </THead>
        <TBody>
          {runs.map((r) => {
            const t = sumPatterns(r.patterns);
            const st = STATUS[r.status] ?? { label: r.status, tone: "slate" as const };
            return (
              <TR key={r.runId}>
                <TD className="whitespace-nowrap tabular">{r.date}{r.testMode ? <Badge tone="violet" className="ml-1.5 text-[10px]">テスト</Badge> : null}</TD>
                <TD className="whitespace-nowrap"><Badge tone={st.tone}>{st.label}</Badge>{r.issue && r.status !== "done" ? <span className="ml-1 text-[11px] text-amber-700">{RUN_ISSUE_LABEL[r.issue] ?? ""}</span> : null}</TD>
                <TD className="text-right tabular">{fmtNum(r.planned)}{r.carriedIn ? <span className="block text-[10px] text-slate-500">繰越 {r.carriedIn}</span> : null}</TD>
                <TD className="text-right tabular font-medium">{fmtNum(t.sent)}</TD>
                <TD className="text-right tabular">{t.failed ? <span className="text-rose-700">{t.failed}</span> : 0}</TD>
                <TD className="text-right"><Rate n={t.lp} d={t.sent} /></TD>
                <TD className="text-right"><Rate n={t.replies} d={t.sent} /></TD>
                <TD className="text-right"><Rate n={t.optOut} d={t.sent} /></TD>
                <TD className="text-right tabular">{fmtNum(t.called)}</TD>
                <TD className="text-right"><Rate n={t.connected} d={t.called} /></TD>
                <TD className="text-right"><Rate n={t.appointments} d={t.connected} /></TD>
                <TD className="text-right tabular">{fmtNum(t.interviews)}</TD>
                <TD className="text-right tabular">{unitPrice > 0 ? `${fmtNum(Math.round(t.sent * segmentsPerSms * unitPrice))}円` : "—"}</TD>
              </TR>
            );
          })}
        </TBody>
      </Table>
    </div>
  );
}

/** 文面パターン別の比較（ABテスト、指示書 19 章）。同じ期間・同じ抽出条件で、送った人を半分ずつに分けている */
export function PatternCompare({ runs }: { runs: RunStat[] }) {
  const by = new Map<string, PatternStat[]>();
  for (const r of runs) for (const p of r.patterns) {
    const k = p.label;
    by.set(k, [...(by.get(k) ?? []), p]);
  }
  const rows = [...by.entries()].map(([label, ps]) => ({ label, ...sumPatterns(ps) })).filter((r) => r.sent + r.failed > 0);
  if (!rows.length) return <p className="py-6 text-center text-sm text-slate-500">比べられる配信がまだありません。</p>;
  const best = (k: "lp" | "replies" | "appointments", d: "sent" | "connected") => {
    const scored = rows.map((r) => ({ label: r.label, v: ratio(r[k], r[d]) })).filter((x) => x.v !== null) as { label: string; v: number }[];
    if (scored.length < 2) return null;
    return scored.sort((a, b) => b.v - a.v)[0].label;
  };
  const bestLp = best("lp", "sent");
  const bestAp = best("appointments", "connected");
  return (
    <div className="space-y-2">
      <div className="overflow-x-auto">
        <Table data-testid="scout-ab">
          <THead>
            <TR>
              <TH>文面</TH><TH className="text-right">送信</TH><TH className="text-right" title="送信 ÷（送信＋失敗）">送信成功率</TH>
              <TH className="text-right">LPを見た人</TH><TH className="text-right">LP複数回</TH><TH className="text-right">返信</TH><TH className="text-right">停止</TH>
              <TH className="text-right">接続</TH><TH className="text-right">アポ</TH><TH className="text-right">面談実施</TH>
            </TR>
          </THead>
          <TBody>
            {rows.map((r) => (
              <TR key={r.label}>
                <TD className="font-medium">{r.label}
                  {bestLp === r.label ? <Badge tone="blue" className="ml-1.5 text-[10px]">LP率が最も高い</Badge> : null}
                  {bestAp === r.label ? <Badge tone="emerald" className="ml-1.5 text-[10px]">アポ率が最も高い</Badge> : null}
                </TD>
                <TD className="text-right tabular">{fmtNum(r.sent)}</TD>
                <TD className="text-right tabular">{fmtPct(ratio(r.sent, r.sent + r.failed))}</TD>
                <TD className="text-right"><Rate n={r.lp} d={r.sent} /></TD>
                <TD className="text-right"><Rate n={r.lpMulti} d={r.sent} /></TD>
                <TD className="text-right"><Rate n={r.replies} d={r.sent} /></TD>
                <TD className="text-right"><Rate n={r.optOut} d={r.sent} /></TD>
                <TD className="text-right"><Rate n={r.connected} d={r.called} /></TD>
                <TD className="text-right"><Rate n={r.appointments} d={r.connected} /></TD>
                <TD className="text-right tabular">{fmtNum(r.interviews)}</TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </div>
      <p className="text-xs text-slate-500">送った人数が少ないうちは差が偶然のことがあります。目安として、各パターン 300 人以上送ってから判断してください。</p>
    </div>
  );
}
