import { fmtNum, fmtPct, ratio } from "@/lib/format";
import { sumPatterns, type RunStat } from "./run-stats";

type Tile = { label: string; value: number; rate?: { n: number; d: number; formula: string } };

/**
 * 朝の配信の KPI（指示書 20 章）。期間内に「配信した日」の人を、送った後の行動まで追いかけて数える。
 * 率は 分母 0 のとき「未計測」（0% と出さない。CLAUDE.md 2 章）。計算式は各タイルの下に表示する。
 */
export function KpiPanel({ runs }: { runs: RunStat[] }) {
  const t = sumPatterns(runs.flatMap((r) => r.patterns));
  const planned = runs.reduce((a, r) => a + r.planned, 0);
  const days = runs.filter((r) => r.status !== "skipped").length;
  const tiles: Tile[] = [
    { label: "配信予定", value: planned },
    { label: "送信成功", value: t.sent, rate: { n: t.sent, d: t.sent + t.failed, formula: "送信成功 ÷（送信成功＋失敗）" } },
    { label: "送信失敗", value: t.failed },
    { label: "LPを見た人", value: t.lp, rate: { n: t.lp, d: t.sent, formula: "LPを見た人 ÷ 送信成功" } },
    { label: "LP複数回", value: t.lpMulti, rate: { n: t.lpMulti, d: t.lp, formula: "2回以上見た人 ÷ LPを見た人" } },
    { label: "返信", value: t.replies, rate: { n: t.replies, d: t.sent, formula: "返信した人 ÷ 送信成功" } },
    { label: "配信停止", value: t.optOut, rate: { n: t.optOut, d: t.sent, formula: "停止した人 ÷ 送信成功" } },
    { label: "架電した人", value: t.called, rate: { n: t.called, d: t.sent, formula: "架電した人 ÷ 送信成功" } },
    { label: "接続", value: t.connected, rate: { n: t.connected, d: t.called, formula: "話せた人 ÷ 架電した人" } },
    { label: "留守電", value: t.voicemail, rate: { n: t.voicemail, d: t.called, formula: "留守電だった人 ÷ 架電した人" } },
    { label: "アポ獲得", value: t.appointments, rate: { n: t.appointments, d: t.connected, formula: "アポ ÷ 接続" } },
    { label: "面談実施", value: t.interviews, rate: { n: t.interviews, d: t.appointments, formula: "面談実施 ÷ アポ" } },
  ];
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6" data-testid="scout-kpi">
        {tiles.map((x) => (
          <div key={x.label} className="rounded-lg border border-border bg-white p-3">
            <p className="text-xs text-slate-500">{x.label}</p>
            <p className="tabular text-2xl font-semibold">{fmtNum(x.value)}</p>
            {x.rate ? (
              <p className="text-xs"><span className={ratio(x.rate.n, x.rate.d) === null ? "text-slate-400" : "font-medium text-primary"}>{fmtPct(ratio(x.rate.n, x.rate.d))}</span>
                <span className="mt-0.5 block text-[10px] text-slate-400">{x.rate.formula}</span></p>
            ) : null}
          </div>
        ))}
      </div>
      <p className="text-xs text-slate-500">
        配信日 {days} 日分。1日あたり：送信 {days ? fmtNum(Math.round(t.sent / days)) : "—"}件・アポ {days ? (t.appointments / days).toFixed(1) : "—"}件。
        成約・売上は人材紹介の管理（求人・選考・成約）が出来てから連動します（今は未計測）。
      </p>
    </div>
  );
}
