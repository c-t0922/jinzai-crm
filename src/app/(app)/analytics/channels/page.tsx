import type { Metadata } from "next";
import Link from "next/link";
import { requireUser } from "@/server/auth/session";
import { createSupabaseServer } from "@/lib/supabase/server";
import { PageBody, PageHeader } from "@/components/layout/page";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { ErrorState } from "@/components/states";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { addDaysJst, fmtNum, todayJst } from "@/lib/format";
import { cn } from "@/lib/utils";
import { CHANNEL_CATEGORY_LABEL, ORGANIC_CATEGORIES, shortUrl, unitCost, type ChannelCategory } from "@/lib/web-inquiry";

export const metadata: Metadata = { title: "集客経路別KPI" };
export const dynamic = "force-dynamic";

type Metrics = {
  inquiries: number; appointments: number; meetingsScheduled: number; meetingsDone: number; jobIntroductions: number;
  screenings: number; offers: number; joined: number; placements: number; revenue: number;
};
type ChannelRow = Metrics & { channel: string; label: string; category: ChannelCategory; active: boolean; cost: number | null; costMonths: number };
type PageRow = Metrics & { page: string; label: string | null; channel: string | null };
type Kpi = { from: string; to: string; monthsInRange: number; rows: (ChannelRow | PageRow)[] };

const METRICS: { key: keyof Metrics; label: string }[] = [
  { key: "inquiries", label: "新規問い合わせ" },
  { key: "appointments", label: "アポ獲得" },
  { key: "meetingsScheduled", label: "面談予約" },
  { key: "meetingsDone", label: "面談実施" },
  { key: "jobIntroductions", label: "求人紹介" },
  { key: "screenings", label: "選考" },
  { key: "offers", label: "内定" },
  { key: "joined", label: "入社" },
  { key: "placements", label: "成約" },
];
const ZERO: Metrics = { inquiries: 0, appointments: 0, meetingsScheduled: 0, meetingsDone: 0, jobIntroductions: 0, screenings: 0, offers: 0, joined: 0, placements: 0, revenue: 0 };

function monthStart(d: string) { return `${d.slice(0, 7)}-01`; }
function monthEnd(d: string) {
  const [y, m] = d.split("-").map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

function range(sp: Record<string, string | undefined>) {
  const today = todayJst();
  const p = sp.p ?? "month";
  const date = /^\d{4}-\d{2}-\d{2}$/;
  if (p === "custom" && date.test(sp.from ?? "") && date.test(sp.to ?? "") && sp.from! <= sp.to!) return { p, from: sp.from!, to: sp.to! };
  if (p === "prev") { const last = addDaysJst(monthStart(today), -1); return { p, from: monthStart(last), to: last }; }
  if (p === "90d") return { p, from: addDaysJst(today, -89), to: today };
  if (p === "year") return { p, from: `${today.slice(0, 4)}-01-01`, to: today };
  return { p: "month", from: monthStart(today), to: today };
}

const sum = (rows: ChannelRow[]) => rows.reduce<Metrics & { cost: number | null }>((a, r) => {
  const o = { ...a };
  for (const k of Object.keys(ZERO) as (keyof Metrics)[]) o[k] = a[k] + r[k];
  o.cost = r.cost == null ? a.cost : (a.cost ?? 0) + r.cost;
  return o;
}, { ...ZERO, cost: null });

const yen = (n: number | null) => (n == null ? <span className="text-slate-400">未計測</span> : `${fmtNum(n)}円`);
const cnt = (n: number, unmeasured = false) => (unmeasured ? <span className="text-slate-400" title="既存住宅リストは Web 問い合わせではないため数えません">—</span> : fmtNum(n));

function Summary({ title, m, tone, note }: { title: string; m: Metrics & { cost: number | null }; tone: string; note?: string }) {
  return (
    <div className={cn("rounded-xl border bg-white p-4", tone)}>
      <div className="text-xs font-semibold text-slate-600">{title}</div>
      <dl className="mt-2 grid grid-cols-4 gap-2 text-center">
        {[["問合せ", m.inquiries], ["面談実施", m.meetingsDone], ["成約", m.placements]].map(([l, n]) => (
          <div key={l as string}><dt className="whitespace-nowrap text-[11px] text-slate-500">{l}</dt><dd className="text-lg font-semibold tabular">{fmtNum(n as number)}</dd></div>
        ))}
        <div><dt className="whitespace-nowrap text-[11px] text-slate-500">売上</dt><dd className="text-lg font-semibold tabular">{fmtNum(m.revenue)}<span className="text-xs">円</span></dd></div>
      </dl>
      {note ? <p className="mt-1 text-[11px] text-slate-500">{note}</p> : null}
    </div>
  );
}

/** P4-08 集客経路別・記事/LP別の KPI。件数・金額だけで個人情報は出さない */
export default async function ChannelKpiPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  await requireUser("analytics.channels");
  const sp = await searchParams;
  const r = range(sp);
  const basis = sp.basis === "last" ? "last" : "first";
  const group = sp.group === "page" ? "page" : "channel";
  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.rpc("inquiry_channel_kpi", { p_from: r.from, p_to: r.to, p_basis: basis, p_group: group });
  const k = data as Kpi | null;
  const qs = (o: Record<string, string>) => new URLSearchParams({ p: r.p, ...(r.p === "custom" ? { from: r.from, to: r.to } : {}), basis, group, ...o }).toString();
  const chRows = group === "channel" && k ? (k.rows as ChannelRow[]) : [];
  const ai = sum(chRows.filter((x) => x.category === "generative_ai"));
  const organic = sum(chRows.filter((x) => ORGANIC_CATEGORIES.includes(x.category)));
  const existing = sum(chRows.filter((x) => x.category === "existing"));
  const unknown = sum(chRows.filter((x) => x.category === "unknown" || x.category === "direct"));
  const costPartial = k && (k.monthsInRange > 1 || r.from.slice(8) !== "01" || r.to !== monthEnd(r.to));

  return (
    <>
      <PageHeader title="集客経路別KPI" description="新規問い合わせから成約・売上まで、集客経路ごと・記事やLPごとに確認します。既存住宅リストへの営業と新規集客は分けて表示します。" />
      <PageBody className="space-y-4">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="flex gap-1" role="group" aria-label="期間">
            {[["month", "今月"], ["prev", "先月"], ["90d", "直近90日"], ["year", "今年"]].map(([p, l]) => (
              <Link key={p} href={`/analytics/channels?${new URLSearchParams({ p, basis, group })}`} className={cn("rounded-md px-2 py-1 ring-1 ring-border", r.p === p ? "bg-primary text-white ring-primary" : "bg-white text-slate-600 hover:bg-slate-50")}>{l}</Link>
            ))}
          </div>
          <form className="flex items-center gap-1" action="/analytics/channels">
            <input type="hidden" name="p" value="custom" /><input type="hidden" name="basis" value={basis} /><input type="hidden" name="group" value={group} />
            <input type="date" name="from" defaultValue={r.from} aria-label="開始日" className="h-7 rounded-md border border-border px-1.5" />〜
            <input type="date" name="to" defaultValue={r.to} aria-label="終了日" className="h-7 rounded-md border border-border px-1.5" />
            <button className="h-7 rounded-md bg-white px-2 ring-1 ring-border hover:bg-slate-50">表示</button>
          </form>
          <div className="flex gap-1" role="group" aria-label="どの流入で数えるか">
            {[["first", "初回流入で集計"], ["last", "最終流入で集計"]].map(([b, l]) => (
              <Link key={b} href={`/analytics/channels?${qs({ basis: b })}`} className={cn("rounded-md px-2 py-1 ring-1 ring-border", basis === b ? "bg-primary text-white ring-primary" : "bg-white text-slate-600 hover:bg-slate-50")}>{l}</Link>
            ))}
          </div>
          <div className="flex gap-1" role="group" aria-label="集計の単位">
            {[["channel", "経路別"], ["page", "記事・LP別"]].map(([g, l]) => (
              <Link key={g} href={`/analytics/channels?${qs({ group: g })}`} className={cn("rounded-md px-2 py-1 ring-1 ring-border", group === g ? "bg-primary text-white ring-primary" : "bg-white text-slate-600 hover:bg-slate-50")}>{l}</Link>
            ))}
          </div>
          <span className="ml-auto text-slate-500 tabular">{r.from.replaceAll("-", "/")}〜{r.to.replaceAll("-", "/")}</span>
        </div>

        {error || !k ? <ErrorState title="読み込めませんでした" description="時間をおいて再読み込みしてください" /> : (
          <>
            {group === "channel" ? (
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4" data-testid="channel-summary">
                <Summary title="生成AI経由（ChatGPT・Gemini・Perplexity ほか）" m={ai} tone="border-violet-200" note="参照元・UTM・本人申告で確認できたものだけ。不明・直接は含めません" />
                <Summary title="新規オーガニック（検索・生成AI・SNS）" m={organic} tone="border-blue-200" />
                <Summary title="既存住宅反響リスト（SMS・架電を含む）" m={existing} tone="border-slate-300" note="問い合わせ数は Web 問い合わせのみ数えます" />
                <Summary title="直接アクセス・流入元不明" m={unknown} tone="border-slate-200" note="AI 経由として推定・集計しません" />
              </div>
            ) : null}
            <Card>
              <CardContent className="overflow-x-auto p-0">
                {!k.rows.length ? (
                  <p className="p-6 text-center text-sm text-slate-500">この期間の記事・LP の問い合わせはありません。</p>
                ) : (
                  <Table data-testid={group === "channel" ? "kpi-by-channel" : "kpi-by-page"}>
                    <THead>
                      <tr>
                        <TH>{group === "channel" ? "集客経路" : "記事・LP"}</TH>
                        {METRICS.map((m) => <TH key={m.key} className="text-right">{m.label}</TH>)}
                        <TH className="text-right">売上</TH>
                        {group === "channel" ? <><TH className="text-right">集客費用</TH><TH className="text-right">問い合わせ単価</TH><TH className="text-right">面談単価</TH><TH className="text-right">成約単価</TH></> : null}
                      </tr>
                    </THead>
                    <TBody>
                      {group === "channel"
                        ? chRows.map((x) => (
                            <TR key={x.channel} className={cn(x.category === "generative_ai" && "bg-violet-50/40")}>
                              <TD className="whitespace-nowrap"><span className="font-medium">{x.label}</span> <Badge tone={x.category === "generative_ai" ? "violet" : x.category === "existing" ? "navy" : "slate"}>{CHANNEL_CATEGORY_LABEL[x.category]}</Badge>{!x.active ? <Badge tone="slate" className="ml-1">停止中</Badge> : null}</TD>
                              {METRICS.map((m) => <TD key={m.key} className="text-right tabular">{cnt(x[m.key], m.key === "inquiries" && x.category === "existing" && x.inquiries === 0)}</TD>)}
                              <TD className="text-right tabular">{fmtNum(x.revenue)}円</TD>
                              <TD className="text-right tabular">{yen(x.cost)}{x.cost != null && k.monthsInRange > x.costMonths ? <div className="text-[10px] text-amber-700">{k.monthsInRange}か月中{x.costMonths}か月分</div> : null}</TD>
                              <TD className="text-right tabular">{yen(unitCost(x.cost, x.inquiries))}</TD>
                              <TD className="text-right tabular">{yen(unitCost(x.cost, x.meetingsDone))}</TD>
                              <TD className="text-right tabular">{yen(unitCost(x.cost, x.placements))}</TD>
                            </TR>
                          ))
                        : (k.rows as PageRow[]).map((x) => (
                            <TR key={x.page}>
                              <TD className="max-w-72"><div className="truncate font-medium" title={x.label ?? x.page}>{x.label || shortUrl(x.page) || x.page}</div><div className="truncate text-[11px] text-slate-500" title={x.page}>{shortUrl(x.page) ?? x.page}</div></TD>
                              {METRICS.map((m) => <TD key={m.key} className="text-right tabular">{fmtNum(x[m.key])}</TD>)}
                              <TD className="text-right tabular">{fmtNum(x.revenue)}円</TD>
                            </TR>
                          ))}
                    </TBody>
                  </Table>
                )}
              </CardContent>
            </Card>
          </>
        )}
        <div className="space-y-1 text-xs text-slate-500">
          <p>数え方：期間内に起きた出来事（問い合わせ受信・アポ登録・面談予定日・面談実施・求人紹介の登録・選考開始・内定・入社日・内定承諾＝成約・売上確定）を、その顧客の経路で数えます（JST の日付境界）。</p>
          <p>顧客の経路：その顧客の最初の Web 問い合わせの{basis === "first" ? "初回" : "最終"}流入。Web 問い合わせが無い顧客は、kintone から取り込んだ人を「既存住宅反響リスト」、それ以外を「流入元不明」とします。テスト送信は含めません。</p>
          <p>単価＝集客費用÷件数。費用は「集客経路・集客費用」で月ごとに入力した金額を、期間にかかる月の分だけ合計します{costPartial ? "（期間が月の途中から・途中までの場合も 1 か月分で計算）" : ""}。費用が未入力・件数が 0 のときは「未計測」と表示し、0 円とはしません。</p>
        </div>
      </PageBody>
    </>
  );
}
