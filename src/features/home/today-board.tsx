import Link from "next/link";
import {
  AlertCircle, BellDot, CalendarCheck, ChevronRight, ClipboardCheck, Inbox, PhoneCall, PhoneForwarded, Sparkles, UserCheck,
} from "lucide-react";
import type { Me } from "@/server/auth/session";
import type { HomeSummary } from "@/server/domain/home/query";
import { paceOf } from "@/lib/pace";
import { can } from "@/lib/permissions";
import { fmtNum, fmtPct, ratio } from "@/lib/format";
import { cn } from "@/lib/utils";
import { APPT_METHOD } from "@/components/status";
import { Delta, GoalRing, MiniBars, ProgressBar } from "./visuals";

const time = (v: string) => new Date(v).toLocaleTimeString("ja-JP", { timeZone: "Asia/Tokyo", hour: "2-digit", minute: "2-digit" });
const SCOPE_LABEL = { all: "全体", team: "チーム", user: "自分" } as const;

/** 「今日の状況」と「次にやること」。開いて 3 秒で現状と次の行動が分かることを目標にした構成 */
export function TodayBoard({ me, s }: { me: Me; s: HomeSummary }) {
  const t = s.periods.today;
  const caller = can(me.roles, "callcenter.use");
  const pace = paceOf(s.periods.month.appointments, s.goals.appointments, s.businessDays);
  const team = s.members.length > 1;
  const lastCall = s.members.reduce<string | null>((a, m) => (m.lastCallAt && (!a || m.lastCallAt > a) ? m.lastCallAt : a), null);

  return (
    <div className="grid grid-cols-1 items-start gap-3 md:gap-4 xl:grid-cols-3">
        {/* 今日の実績（最重要）。スマホでは 今日 → 目標 → 次にやること → 担当者別 の順に縦に並べる */}
        <section aria-labelledby="today-h" className="rounded-xl border border-border bg-white p-4 shadow-card md:p-5 xl:col-span-2 xl:col-start-1 xl:row-start-1" data-testid="today-summary">
          <div className="flex items-baseline justify-between gap-2">
            <h2 id="today-h" className="text-sm font-semibold text-slate-900">今日の実績<span className="ml-1.5 text-xs font-normal text-slate-500">（{SCOPE_LABEL[s.scope]}）</span></h2>
            <span className="text-[11px] text-slate-400">比較は途中経過どうし</span>
          </div>
          <div className="mt-3 grid grid-cols-3 divide-x divide-border">
            <Metric href="/analytics/hours?period=today" testId="today-calls" label="架電" value={t.calls} sub={lastCall ? `最終架電 ${time(lastCall)}` : "本日まだ架電なし"}
              deltas={[["昨日", s.periods.yesterdaySameTime.calls], ["先週", s.periods.lastWeekSameTime.calls]]} first />
            <Metric href="/analytics/sales?period=today" testId="today-connects" label="接続" value={t.connects} sub={`接続率 ${fmtPct(ratio(t.connects, t.calls))}`}
              deltas={[["昨日", s.periods.yesterdaySameTime.connects], ["先週", s.periods.lastWeekSameTime.connects]]} />
            <Metric href="/analytics/members?period=today" testId="today-appointments" label="アポ" value={t.appointments} sub={`アポ率 ${fmtPct(ratio(t.appointments, t.connects))}`} accent
              deltas={[["昨日", s.periods.yesterdaySameTime.appointments], ["先週", s.periods.lastWeekSameTime.appointments]]} />
          </div>
          <div className="mt-4 grid grid-cols-2 gap-4 border-t border-border pt-3">
            <div>
              <p className="mb-1 text-[11px] text-slate-500">架電数（直近14日）</p>
              <MiniBars data={s.series.map((d) => ({ day: d.day, value: d.calls }))} label="直近14日の架電数" />
            </div>
            <div>
              <p className="mb-1 text-[11px] text-slate-500">アポ数（直近14日）</p>
              <MiniBars data={s.series.map((d) => ({ day: d.day, value: d.appointments }))} label="直近14日のアポ数" tone="emerald" />
            </div>
          </div>
        </section>

        {/* 今月の目標 */}
        <section aria-labelledby="goal-h" className="rounded-xl border border-border bg-white p-4 shadow-card md:p-5 xl:col-start-3 xl:row-start-1" data-testid="month-goal">
          <h2 id="goal-h" className="text-sm font-semibold">今月のアポ目標</h2>
          <div className="mt-3 flex items-center gap-4">
            <GoalRing pct={pace?.pct ?? null} label={pace ? `今月のアポ目標 ${Math.round(pace.pct * 100)}%` : "目標未設定"}>
              {pace ? (
                <span>
                  <span className="tabular block text-xl font-semibold leading-none">{Math.round(pace.pct * 100)}<span className="text-xs">%</span></span>
                  <span className="text-[10px] text-slate-500">達成率</span>
                </span>
              ) : <span className="text-[11px] text-slate-400">未設定</span>}
            </GoalRing>
            <div className="min-w-0 text-sm">
              <p className="tabular"><span className="text-2xl font-semibold">{fmtNum(s.periods.month.appointments)}</span><span className="text-slate-500"> / {s.goals.appointments ? fmtNum(s.goals.appointments) : "—"} 件</span></p>
              {pace ? (
                pace.achieved ? (
                  <p className="mt-1 inline-flex items-center gap-1 text-xs font-medium text-emerald-700"><Sparkles className="size-3.5" aria-hidden /> 今月の目標を達成しました</p>
                ) : (
                  <>
                    <p className={cn("mt-1 text-xs font-medium", pace.diff >= 0 ? "text-emerald-700" : "text-amber-700")}>
                      目安より {pace.diff >= 0 ? "+" : ""}{pace.diff.toFixed(1)} 件{pace.diff >= 0 ? "（順調）" : "（遅れ）"}
                    </p>
                    <p className="text-xs text-slate-500">あと {fmtNum(pace.remaining)} 件（今日を含む残り {pace.remainingDays} 営業日で 1日 {pace.perDay.toFixed(1)} 件）</p>
                  </>
                )
              ) : (
                <p className="mt-1 text-xs text-slate-500">{can(me.roles, "admin.goals") ? <Link href="/admin/goals" className="text-accent-blue hover:underline">目標を設定する</Link> : "目標が未設定です"}</p>
              )}
            </div>
          </div>
          <p className="mt-3 border-t border-border pt-2 text-[11px] text-slate-400">目安＝月間目標を月〜金の営業日で按分（今月 {s.businessDays.elapsed}/{s.businessDays.total} 日目）</p>
        </section>

        {/* 次にやること */}
        <NextActions me={me} s={s} caller={caller} />

        {/* 担当者別（チーム・全体を見る人のみ） */}
        {team ? (
          <section aria-labelledby="members-h" className="rounded-xl border border-border bg-white shadow-card xl:col-span-2 xl:col-start-1 xl:row-span-3 xl:row-start-2" data-testid="members-today">
            <div className="flex items-center justify-between px-4 pb-2 pt-3 md:px-5">
              <h2 id="members-h" className="text-sm font-semibold">担当者別　今日</h2>
              <Link href="/analytics/members?period=today" className="text-xs text-accent-blue hover:underline">詳しく分析</Link>
            </div>
            <ul className="divide-y divide-border">
              {s.members.map((m, i) => (
                <li key={m.userId}>
                  <Link href={`/dashboard?user=${m.userId}#detail`} className="grid grid-cols-[1.25rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-4 py-2.5 hover:bg-slate-50 md:grid-cols-[1.25rem_minmax(0,10rem)_repeat(3,4.5rem)_minmax(0,1fr)] md:px-5">
                    <span className={cn("tabular text-xs", i < 3 && m.appointments > 0 ? "font-semibold text-emerald-700" : "text-slate-400")}>{i + 1}</span>
                    <span className="min-w-0">
                      <span className="block truncate text-[13px] font-medium">{m.name}{m.isMe ? <span className="ml-1 text-[11px] font-normal text-slate-400">（自分）</span> : null}</span>
                      <span className="block text-[11px] text-slate-400">{m.lastCallAt ? `最終架電 ${time(m.lastCallAt)}` : "本日未稼働"}</span>
                    </span>
                    {/* スマホ：数字を1行に */}
                    <span className="tabular text-right text-xs text-slate-600 md:hidden">
                      架電 <b className="text-slate-900">{m.calls}</b>　接続 <b className="text-slate-900">{m.connects}</b>　アポ <b className="text-emerald-700">{m.appointments}</b>
                    </span>
                    <span className="tabular hidden text-right text-sm md:block"><span className="text-[11px] text-slate-400">架電 </span>{m.calls}</span>
                    <span className="tabular hidden text-right text-sm md:block"><span className="text-[11px] text-slate-400">接続 </span>{m.connects}</span>
                    <span className="tabular hidden text-right text-sm font-semibold text-emerald-700 md:block"><span className="text-[11px] font-normal text-slate-400">アポ </span>{m.appointments}</span>
                    <span className="col-span-2 col-start-2 flex items-center gap-2 md:col-span-1 md:col-start-auto md:pl-3">
                      <ProgressBar value={m.monthAppointments} max={m.monthGoal} label={`${m.name} 今月のアポ目標`} />
                      <span className="tabular shrink-0 text-[11px] text-slate-500">今月 {m.monthAppointments}{m.monthGoal ? `/${m.monthGoal}` : ""}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {/* 今日の面談 */}
        {s.apptsTodayList.length ? (
          <section aria-labelledby="appt-h" className="rounded-xl border border-border bg-white shadow-card xl:col-start-3">
            <div className="flex items-center justify-between px-4 pb-1 pt-3 md:px-5">
              <h2 id="appt-h" className="text-sm font-semibold">今日の面談</h2>
              {can(me.roles, "appointments.view") ? <Link href="/appointments" className="text-xs text-accent-blue hover:underline">すべて</Link> : null}
            </div>
            <ul className="divide-y divide-border pb-1">
              {s.apptsTodayList.map((a) => (
                <li key={a.id} className="flex items-center gap-3 px-4 py-2 text-[13px] md:px-5">
                  <span className="tabular w-11 font-medium">{time(a.at)}</span>
                  <span className="min-w-0 flex-1 truncate">{a.name ?? "（顧客名は非表示）"}</span>
                  <span className="shrink-0 text-[11px] text-slate-500">{APPT_METHOD[a.method] ?? a.method}・{a.advisor ?? "CA未定"}</span>
                  {a.status === "done" ? <span className="shrink-0 text-[11px] text-emerald-700">実施済</span> : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
    </div>
  );
}

function Metric({ label, value, sub, deltas, accent, first, testId, href }: {
  label: string; value: number; sub: string | null; deltas: [string, number][]; accent?: boolean; first?: boolean; testId: string; href: string;
}) {
  return (
    <Link href={href} className={cn("group min-w-0 rounded-md transition-colors hover:bg-slate-50", first ? "pr-2 md:pr-4" : "px-2 md:px-4")} data-testid={testId}>
      <p className="flex items-center text-xs font-medium text-slate-500">{label}<ChevronRight className="size-3.5 text-slate-300 opacity-0 transition-opacity group-hover:opacity-100" aria-hidden /></p>
      <p className={cn("tabular text-[28px] font-semibold leading-tight tracking-tight md:text-4xl", accent && value > 0 && "text-emerald-700")}>{fmtNum(value)}</p>
      <p className={cn("tabular h-4 text-[11px] text-slate-500", sub?.includes("未計測") && "text-slate-400")}>{sub ?? " "}</p>
      <div className="mt-1.5 space-y-0.5 text-[11px]">
        {deltas.map(([l, b]) => <Delta key={l} current={value} base={b} label={l} className="flex" />)}
      </div>
    </Link>
  );
}

function NextActions({ me, s, caller }: { me: Me; s: HomeSummary; caller: boolean }) {
  const p = s.pending;
  const canAppt = can(me.roles, "appointments.view");
  // 遷移先の権限が無い項目は件数だけ表示する（経営陣はチームの未処理件数を把握できればよい）
  const rows: { key: string; icon: React.ComponentType<{ className?: string }>; label: string; count: number; href: string | null; tone: "amber" | "blue" | "rose" | "slate" }[] = [
    { key: "recall", icon: PhoneForwarded, label: caller ? "再架電の時刻を過ぎた顧客" : "再架電の時刻を過ぎた顧客（チーム）", count: p.recallDue, href: caller ? "/call-center" : null, tone: "amber" },
    { key: "new", icon: Inbox, label: "新規反響（未架電）", count: p.newLeads, href: caller ? "/call-center" : null, tone: "blue" },
    { key: "appt", icon: CalendarCheck, label: "今日の面談予定", count: p.apptsToday, href: canAppt ? "/appointments?view=today" : null, tone: "blue" },
    { key: "apptResult", icon: ClipboardCheck, label: "面談結果が未入力", count: p.apptsNeedResult, href: canAppt ? "/appointments?view=past" : null, tone: "rose" },
    { key: "handoff", icon: UserCheck, label: "引き継ぎ未確認", count: p.handoffs, href: canAppt ? "/appointments" : null, tone: "amber" },
  ];
  if (canAppt) rows.push({ key: "tasks", icon: AlertCircle, label: "期限切れのタスク", count: p.tasksOverdue, href: "/tasks", tone: "rose" });
  rows.push({ key: "unread", icon: BellDot, label: "未読の通知", count: p.unread, href: canAppt ? "/tasks" : null, tone: "slate" });
  const open = rows.filter((r) => r.count > 0);
  const TONE = { amber: "bg-amber-50 text-amber-700", blue: "bg-blue-50 text-blue-700", rose: "bg-rose-50 text-rose-700", slate: "bg-slate-100 text-slate-600" };
  return (
    <section aria-labelledby="next-h" className="rounded-xl border border-border bg-white shadow-card xl:col-start-3 xl:row-start-2" data-testid="next-actions">
      <h2 id="next-h" className="px-4 pb-1 pt-3 text-sm font-semibold md:px-5">{caller ? "次にやること" : "対応待ち・未処理"}</h2>
      {caller ? (
        <div className="px-4 pb-2 pt-1 md:px-5">
          <Link href="/call-center" className="flex h-12 items-center justify-between rounded-lg bg-primary px-4 text-white shadow-sm transition-colors hover:bg-primary/90 active:scale-[0.99]" data-testid="start-calling">
            <span className="flex items-center gap-2 text-[15px] font-semibold"><PhoneCall className="size-5" aria-hidden /> 架電を始める</span>
            <span className="tabular text-xs text-white/80">今かけられる {fmtNum(p.myCallable)} 件<ChevronRight className="ml-0.5 inline size-4" aria-hidden /></span>
          </Link>
        </div>
      ) : null}
      {open.length === 0 ? (
        <p className="px-4 pb-4 pt-1 text-xs text-slate-500 md:px-5">対応待ちはありません。</p>
      ) : (
        <ul className="pb-1">
          {open.map((r) => {
            const body = (
              <>
                <span className={cn("grid size-7 shrink-0 place-items-center rounded-md", TONE[r.tone])}><r.icon className="size-4" /></span>
                <span className="min-w-0 flex-1 truncate text-[13px]">{r.label}</span>
                <span className="tabular text-sm font-semibold">{fmtNum(r.count)}</span>
              </>
            );
            return (
              <li key={r.key}>
                {r.href ? (
                  <Link href={r.href} className="flex min-h-11 items-center gap-3 px-4 py-1.5 hover:bg-slate-50 md:px-5">
                    {body}
                    <ChevronRight className="size-4 text-slate-300" aria-hidden />
                  </Link>
                ) : (
                  <div className="flex min-h-11 items-center gap-3 px-4 py-1.5 pr-11 md:px-5 md:pr-12">{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {caller && s.upcoming.length ? (
        <div className="border-t border-border px-4 pb-3 pt-2 md:px-5">
          <p className="mb-1 text-[11px] font-medium text-slate-500">今日の再架電予定</p>
          <ul className="space-y-0.5">
            {s.upcoming.map((u) => (
              <li key={u.contactId}>
                <Link href={`/call-center?contact=${u.contactId}`} className="flex items-center gap-2 rounded px-1 py-1 text-[13px] hover:bg-slate-50">
                  <span className={cn("tabular w-11 text-xs", new Date(u.at).getTime() <= Date.parse(s.now) ? "font-semibold text-amber-700" : "text-slate-500")}>{time(u.at)}</span>
                  <span className="min-w-0 flex-1 truncate">{u.name}</span>
                  <PhoneCall className="size-3.5 text-slate-400" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
