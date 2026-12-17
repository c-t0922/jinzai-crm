import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { requireUser } from "@/server/auth/session";
import { createSupabaseServer } from "@/lib/supabase/server";
import { can } from "@/lib/permissions";
import { PageBody, PageHeader } from "@/components/layout/page";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { ErrorState } from "@/components/states";
import { fmtDateTime, fmtNum } from "@/lib/format";
import { cn } from "@/lib/utils";
import { normalizeScoutSettings, buildScoutSms, smsCost, jstNow, toMinutes } from "@/lib/scout";
import { getSmsProvider } from "@/server/integrations/sms";
import { loadSmsTemplates } from "@/features/sms/templates-load";
import { SmsTemplateManager } from "@/features/sms/sms-template-manager";
import { DeliveryStatus, type ScoutToday } from "@/features/scout/today-board";
import { ScoutSettingsForm, type TemplateOpt } from "@/features/scout/scout-settings-form";
import { ScoutControls, ScoutFastForward, ScoutTestSend } from "@/features/scout/scout-controls";
import { PatternCompare, RunStatsTable, type RunStat } from "@/features/scout/run-stats";
import { KpiPanel } from "@/features/scout/kpi-panel";
import { KPI_PERIODS, periodRange, type KpiPeriod } from "@/features/scout/kpi-period";

export const metadata: Metadata = { title: "SMS管理（自動配信）" };
export const dynamic = "force-dynamic";

const TABS = [
  { key: "dashboard", label: "ダッシュボード" },
  { key: "settings", label: "自動配信の設定" },
  { key: "templates", label: "文面（テンプレート）" },
  { key: "kpi", label: "KPI" },
  { key: "history", label: "配信日別の成果・ABテスト" },
  { key: "optouts", label: "配信停止者" },
] as const;
type TabKey = (typeof TABS)[number]["key"];

const OPTOUT_SOURCE: Record<string, string> = { link: "専用ページ", one_click: "メールのワンクリック", manual: "手動・架電で停止", sms_reply: "SMSの返信" };

/**
 * SMS管理（P1-SCOUT-06、指示書 10 章）。朝の自動配信の状態・操作・設定・文面・成果をまとめた画面。
 * 見られるのは管理者・PM。設定の変更・配信の開始はシステム管理者だけ（止めるのは PM も可）。
 * 受信箱・未対応の返信は既存の「SMSのやり取り」（/messages）、送信エラーは「本日の架電」のエラー一覧を使う。
 */
export default async function SmsPage({ searchParams }: { searchParams: Promise<{ tab?: string; p?: string; from?: string; to?: string }> }) {
  const me = await requireUser("scout.view");
  const isAdmin = can(me.roles, "scout.manage");
  const sp = await searchParams;
  const tab = (TABS.find((t) => t.key === sp.tab)?.key ?? "dashboard") as TabKey;
  const supabase = await createSupabaseServer();
  const today = jstNow().date;
  const period = (KPI_PERIODS.find((x) => x.key === sp.p)?.key ?? "this_month") as KpiPeriod;
  const range = tab === "kpi" ? periodRange(period, today, { from: sp.from, to: sp.to }) : periodRange("custom", today);
  const from = range.from;
  const to = range.to;
  const [{ data: rules }, { data: todayData, error }, templates, { data: runsRaw }, h] = await Promise.all([
    supabase.from("call_rules").select("key, value").in("key", ["scout_settings", "dm_settings"]),
    supabase.rpc("scout_today", { p_view: "errors", p_date: null }),
    loadSmsTemplates(["scout", "voicemail"]),
    tab === "dashboard" || tab === "history" || tab === "kpi" ? supabase.rpc("scout_run_stats", { p_from: from, p_to: to }) : Promise.resolve({ data: [] }),
    headers(),
  ]);
  const settings = normalizeScoutSettings(rules?.find((r) => r.key === "scout_settings")?.value);
  const dm = (rules?.find((r) => r.key === "dm_settings")?.value ?? {}) as { sender_name?: string; sms_daily_limit_per_device?: number };
  const senderName = String(dm.sender_name ?? "");
  const origin = settings.app_origin || `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
  const provider = getSmsProvider();
  const live = !!provider?.live;
  // テストモード（送らない設定）のときは端末が無いものとして表示する
  const devices = live ? (provider?.devices().length ?? 0) : 0;
  const perDevice = Number(dm.sms_daily_limit_per_device ?? 100);
  const capacity = Math.max(0, devices * (perDevice - settings.reserve_per_device));
  const runs = (runsRaw ?? []) as RunStat[];
  const d = todayData as ScoutToday | null;
  const opts: TemplateOpt[] = templates.map((t) => ({ id: t.id, label: t.label, body: t.body, purpose: t.purpose ?? "dm" }));
  const scoutOpts = opts.filter((t) => t.purpose === "scout");
  const firstActive = scoutOpts.find((t) => settings.templates.some((w) => w.id === t.id && w.weight > 0)) ?? scoutOpts[0];
  const segs = firstActive
    ? smsCost(buildScoutSms({ body: firstActive.body, lastName: "長谷川", origin, token: "x".repeat(10), serviceName: settings.service_name, senderName: senderName || "送信者名" }), settings.sms_unit_price).segments
    : 2;
  const { data: masters } = tab === "settings" ? await supabase.from("call_result_masters").select("code, label, category").in("category", ["unreachable"]).order("sort_order") : { data: [] };

  return (
    <>
      <PageHeader title="SMS管理（自動配信）" description="毎朝のスカウトSMSの自動配信・文面・成果。送れた人はそのまま「本日の架電」に並びます" />
      <PageBody>
        <nav className="-mt-1 mb-4 flex gap-1 overflow-x-auto border-b border-border" aria-label="SMS管理のメニュー">
          {TABS.map((t) => (
            <Link key={t.key} href={t.key === "dashboard" ? "/sms" : `/sms?tab=${t.key}`} aria-current={tab === t.key ? "page" : undefined}
              className={cn("-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm", tab === t.key ? "border-primary font-semibold text-primary" : "border-transparent text-slate-600 hover:text-slate-900")}>{t.label}</Link>
          ))}
          <Link href="/messages" className="-mb-px whitespace-nowrap border-b-2 border-transparent px-3 py-2 text-sm text-slate-600 hover:text-slate-900">受信箱・返信対応 ↗</Link>
        </nav>

        {tab === "dashboard" ? (
          error || !d ? <ErrorState title="読み込めませんでした" description="時間をおいて再読み込みしてください" /> : (
            <div className="space-y-4">
              <DeliveryStatus data={d} canManage={false} />
              <ScoutControls flags={{ enabled: settings.enabled, paused: settings.paused, emergencyStop: settings.emergency_stop }} isAdmin={isAdmin} live={live} />
              {!live ? (
                <p className="rounded-md bg-violet-50 px-3 py-2 text-sm text-violet-900 ring-1 ring-inset ring-violet-200" data-testid="scout-test-mode">
                  テストモード：SMS を送る端末・配信会社が設定されていないため、実際には送りません（送ったことにもしません。「テスト」と表示します）。
                </p>
              ) : null}
              {!senderName.trim() ? <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">送信者名が未設定のため配信できません。<Link href="/dm" className="underline">DM配信の設定</Link>で入れてください。</p> : null}
              <div className="grid gap-4 lg:grid-cols-3">
                <Card>
                  <CardHeader><CardTitle>今日の配信</CardTitle></CardHeader>
                  <CardContent className="grid grid-cols-2 gap-3 text-sm">
                    <Stat label="配信予定" v={d.kpi.planned} /><Stat label="送信完了" v={d.kpi.sent} />
                    <Stat label="送信待ち" v={d.kpi.queued} /><Stat label="失敗" v={d.kpi.failed} warn={d.kpi.failed > 0} href="/today?view=errors" />
                    <Stat label="LPを見た人" v={d.kpi.lpVisitors} /><Stat label="返信" v={d.kpi.replied} href="/messages" />
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader><CardTitle>送れる量と費用（目安）</CardTitle></CardHeader>
                  <CardContent className="space-y-1.5 text-sm">
                    <p>1日の配信件数：<b className="tabular">{fmtNum(settings.daily_count)}件</b>（{settings.start}〜{settings.end}）</p>
                    <p>端末で送れる量：{devices ? <b className="tabular">{devices}台 × {perDevice - settings.reserve_per_device}件 ＝ {fmtNum(capacity)}件</b> : <b>端末なし（テストモード）</b>}</p>
                    {devices && capacity < settings.daily_count ? <p className="text-xs text-amber-700">設定の件数に足りません。足りない分は翌日に回ります。</p> : null}
                    {devices && settings.reserve_per_device === 0 ? <p className="text-xs text-amber-700">朝の配信で端末の上限を使い切ると、その日は留守電SMS・個別返信が送れません（設定の「残す通数」で調整）。</p> : null}
                    <p>1人あたり：約{segs}通分（70文字で1通）</p>
                    <p>費用：{settings.sms_unit_price > 0 ? <b className="tabular">1日 約{fmtNum(Math.round(settings.daily_count * segs * settings.sms_unit_price))}円・月（20日）約{fmtNum(Math.round(settings.daily_count * segs * settings.sms_unit_price * 20))}円</b> : "今のスマホ方式は通信プランの定額内（単価を入れると計算します）"}</p>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader><CardTitle>テスト送信（自分の携帯へ）</CardTitle></CardHeader>
                  <CardContent>{scoutOpts.length ? <ScoutTestSend templates={scoutOpts} /> : <p className="text-sm text-slate-500">文面がありません</p>}</CardContent>
                </Card>
              </div>
              {isAdmin && !live ? (
                <Card>
                  <CardHeader><CardTitle>動作の確認（テストモード専用）</CardTitle><span className="text-xs text-slate-500">配信時刻を待たずに、自動配信を「開始から○分後」として動かします。実際には送りません</span></CardHeader>
                  <CardContent><ScoutFastForward windowMinutes={Math.max(1, toMinutes(settings.end) - toMinutes(settings.start))} /></CardContent>
                </Card>
              ) : null}
              <Card>
                <CardHeader><CardTitle>最近の配信</CardTitle><Link href="/sms?tab=history" className="text-xs text-accent-blue hover:underline">30日分の成果・ABテスト</Link></CardHeader>
                <CardContent><RunStatsTable runs={runs.slice(0, 7)} segmentsPerSms={segs} unitPrice={settings.sms_unit_price} /></CardContent>
              </Card>
            </div>
          )
        ) : null}

        {tab === "settings" ? (
          <ScoutSettingsForm initial={settings} templates={opts} canEdit={isAdmin} senderName={senderName} origin={origin}
            voicemailCodes={(masters ?? []).map((m) => ({ code: m.code as string, label: m.label as string }))} />
        ) : null}

        {tab === "templates" ? (
          <div className="grid gap-4 xl:grid-cols-2">
            <Card>
              <CardHeader><CardTitle>朝のスカウトSMS</CardTitle><span className="text-xs text-slate-500">どれを何%で送るかは「自動配信の設定」で選びます</span></CardHeader>
              <CardContent><SmsTemplateManager purpose="scout" canEdit={isAdmin} senderName={senderName} origin={origin} templates={templates.filter((t) => t.purpose === "scout")} /></CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle>留守電SMS</CardTitle></CardHeader>
              <CardContent><SmsTemplateManager purpose="voicemail" canEdit={isAdmin} senderName={senderName} origin={origin} templates={templates.filter((t) => t.purpose === "voicemail")} /></CardContent>
            </Card>
          </div>
        ) : null}

        {tab === "kpi" ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="期間">
              {KPI_PERIODS.filter((x) => x.key !== "custom").map((x) => (
                <Link key={x.key} href={`/sms?tab=kpi&p=${x.key}`} aria-current={period === x.key ? "true" : undefined}
                  className={cn("rounded-md px-2.5 py-1 text-sm ring-1 ring-inset", period === x.key ? "bg-primary text-white ring-primary" : "bg-white text-slate-700 ring-border hover:bg-slate-50")}>{x.label}</Link>
              ))}
              <form className="ml-1 flex items-center gap-1 text-sm" action="/sms">
                <input type="hidden" name="tab" value="kpi" /><input type="hidden" name="p" value="custom" />
                <input type="date" name="from" defaultValue={from} aria-label="開始日" className="h-8 rounded-md border border-border px-2" />
                <span className="text-slate-400">〜</span>
                <input type="date" name="to" defaultValue={to} aria-label="終了日" className="h-8 rounded-md border border-border px-2" />
                <button type="submit" className={cn("h-8 rounded-md px-2.5 ring-1 ring-inset", period === "custom" ? "bg-primary text-white ring-primary" : "bg-white ring-border hover:bg-slate-50")}>期間指定で見る</button>
              </form>
            </div>
            <p className="text-sm text-slate-600"><b className="tabular">{from}</b> 〜 <b className="tabular">{to}</b> に配信した人の成果</p>
            <KpiPanel runs={runs} />
            <Card>
              <CardHeader><CardTitle>文面パターンの比較（この期間）</CardTitle></CardHeader>
              <CardContent><PatternCompare runs={runs} /></CardContent>
            </Card>
          </div>
        ) : null}

        {tab === "history" ? (
          <div className="space-y-4">
            <Card>
              <CardHeader><CardTitle>配信日別の成果（30日）</CardTitle><span className="text-xs text-slate-500">その日に送った人が、送った後に起こした行動だけを数えます</span></CardHeader>
              <CardContent><RunStatsTable runs={runs} segmentsPerSms={segs} unitPrice={settings.sms_unit_price} /></CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle>文面パターンの比較（ABテスト・30日）</CardTitle></CardHeader>
              <CardContent><PatternCompare runs={runs} /></CardContent>
            </Card>
          </div>
        ) : null}

        {tab === "optouts" ? <OptOuts /> : null}
      </PageBody>
    </>
  );
}

function Stat({ label, v, warn, href }: { label: string; v: number; warn?: boolean; href?: string }) {
  const inner = <><p className="text-xs text-slate-500">{label}</p><p className={cn("tabular text-xl font-semibold", warn && "text-rose-700")}>{fmtNum(v)}</p></>;
  return href ? <Link href={href} className="rounded-md p-1 hover:bg-slate-50">{inner}</Link> : <div className="p-1">{inner}</div>;
}

/** 配信停止者（直近 200 人）。電話番号は出さない。解除は「SMSのやり取り」の会話から（理由必須・P2-DM-24） */
async function OptOuts() {
  const supabase = await createSupabaseServer();
  const [{ data, error }, { count }] = await Promise.all([
    supabase.from("dm_optouts").select("id, source, created_at, contact:contacts(id, full_name)").order("created_at", { ascending: false }).limit(200),
    supabase.from("dm_optouts").select("id", { count: "exact", head: true }),
  ]);
  if (error) return <ErrorState title="読み込めませんでした" description="時間をおいて再読み込みしてください" />;
  const rows = (data ?? []) as unknown as { id: string; source: string; created_at: string; contact: { id: string; full_name: string | null } | null }[];
  return (
    <Card>
      <CardHeader><CardTitle>配信停止者（全 {fmtNum(count ?? rows.length)} 人）</CardTitle><span className="text-xs text-slate-500">この人たちには朝の配信・留守電SMS・DM を送りません。住宅事業の連絡には影響しません</span></CardHeader>
      <CardContent>
        {rows.length ? (
          <Table data-testid="scout-optouts">
            <THead><TR><TH>お客様</TH><TH>停止の方法</TH><TH>日時</TH></TR></THead>
            <TBody>
              {rows.map((r) => (
                <TR key={r.id}>
                  <TD>{r.contact ? <Link href={`/messages/${r.contact.id}`} className="text-accent-blue hover:underline">{r.contact.full_name ?? "（名前なし）"}</Link> : "（顧客データなし）"}</TD>
                  <TD>{OPTOUT_SOURCE[r.source] ?? r.source}</TD>
                  <TD className="tabular">{fmtDateTime(r.created_at)}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        ) : <p className="py-6 text-center text-sm text-slate-500">配信停止者はいません。</p>}
        <p className="mt-2 text-xs text-slate-500">間違って停止になった方は、名前を押して開く会話画面の「配信停止を解除」から戻せます（理由の入力が必要・記録が残ります）。</p>
      </CardContent>
    </Card>
  );
}
