import { headers } from "next/headers";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ListPlus, MessageSquareReply } from "lucide-react";
import { FOLLOWUP_KIND_LABEL, type FollowupKind } from "@/lib/dm-followup";
import { requireUser } from "@/server/auth/session";
import { createSupabaseServer } from "@/lib/supabase/server";
import { PageBody, PageHeader } from "@/components/layout/page";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { EmptyState } from "@/components/states";
import { StatTile } from "@/features/kpi/stat-tile";
import { fmtDateTime, fmtNum, fmtPct, ratio } from "@/lib/format";
import { CAREER_TIMING_LABEL, DM_RESPONSE_LABEL, PREFERRED_TIME_LABEL, senderReady } from "@/lib/dm-email";
import { DmSendPanel } from "@/features/dm/dm-send-panel";
import { loadSmsTemplates } from "@/features/sms/templates-load";
import { DmCallerPanel } from "@/features/dm/dm-caller";
import { DmLpVariant } from "@/features/dm/dm-lp-variant";
import { getSmsProvider } from "@/server/integrations/sms";
import { DmStatusBadge, type CampaignRow } from "@/features/dm/shared";
import { DmExtendButton } from "@/features/dm/dm-extend-button";
import { describeFilter } from "@/lib/filter-fields";
import { DM_STATE_LABEL, dmProgress } from "@/lib/dm-progress";

export const metadata: Metadata = { title: "DM配信の詳細" };

type Responder = {
  contactId: string; name: string; pref: string | null; response: string; preferredTime: string | null; replyText: string | null; respondedAt: string | null;
  bookedSlot: string | null; careerTiming: string | null; customerNote: string | null; openedAt: string | null; openCount: number;
  queueState: string; callable: boolean; assignee: string | null;
};

export default async function DmDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser("dm.manage");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const supabase = await createSupabaseServer();
  const [{ data: rows }, { data: resp }, { data: rule }, { data: today }, { data: smsTodayRaw }, { data: camp }, { data: callers }, { data: roundsRaw }, templates, { data: patternRaw }] = await Promise.all([
    supabase.rpc("dm_campaign_stats", { p_campaign: id }),
    supabase.rpc("dm_responders", { p_campaign: id, p_limit: 500 }),
    supabase.from("call_rules").select("value").eq("key", "dm_settings").maybeSingle(),
    supabase.rpc("dm_sent_today"),
    supabase.rpc("dm_sms_sent_today"),
    supabase.from("dm_campaigns").select("caller_id, lp_variant, followup, followup_kinds, followup_not_talked").eq("id", id).maybeSingle(),
    supabase.rpc("dm_callers"),
    supabase.rpc("dm_campaign_rounds", { p_campaign: id }),
    loadSmsTemplates(),
    supabase.rpc("dm_campaign_pattern_stats", { p_campaign: id }),
  ]);
  // パターン別の反応（P2-DM-20）。パターンで送った人がいるときだけ表に出す
  type PatternRow = { label: string | null; sent: number; opened: number; booked: number; replied: number; optOut: number };
  const patternRows = ((patternRaw ?? []) as PatternRow[]);
  const showPatterns = patternRows.some((p) => p.label);
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
  const c = ((rows ?? []) as CampaignRow[])[0];
  if (!c) notFound();
  // 条件に合う、まだ対象に入っていない人（分割配信の前に件数の上限つきで作った配信を続けて送るため）。数えられなければ出さない
  // 追いかけ配信（P2-DM-25）は、反応した人のうち、まだこの配信に入っていない送れる人を数える
  const { data: pv } = camp?.followup
    ? await supabase.rpc("dm_followup_preview", { p_filter: c.filter ?? {}, p_kinds: camp.followup_kinds ?? [], p_not_talked: !!camp.followup_not_talked })
    : await supabase.rpc("dm_preview", { p_filter: c.filter ?? {}, p_channel: c.channel });
  const addable = Number((pv as { eligible?: number } | null)?.eligible ?? 0);
  const s = (rule?.value ?? {}) as Record<string, string | number | undefined>;
  const ok = senderReady({ name: String(s.sender_name ?? ""), email: String(s.sender_email ?? ""), address: String(s.sender_address ?? ""), contact: String(s.sender_contact ?? "") });
  const isSms = c.channel === "sms";
  const sms = getSmsProvider();
  const smsToday = (smsTodayRaw ?? {}) as Record<string, number>;
  const perDevice = Number(s.sms_daily_limit_per_device ?? 100);
  const room = isSms
    ? (sms?.devices() ?? []).reduce((a, d) => a + Math.max(perDevice - (smsToday[d.key] ?? 0), 0), 0)
    : Math.max(Number(s.daily_limit ?? 300) - Number(today ?? 0), 0);
  const canSend = isSms ? !!(sms && String(s.sender_name ?? "").trim() && String(s.sender_address ?? "").trim() && String(s.sender_contact ?? "").trim()) : ok;
  const responders = (resp ?? []) as Responder[];
  const sentPct = (n: number) => (c.sent ? fmtPct(ratio(n, c.sent)) : "未計測");
  const pg = dmProgress(c);
  const conditions = [
    // 追いかけ配信（P2-DM-25）は選んだ反応の種類も条件として見せる
    ...(camp?.followup ? [`DMの反応：${((camp.followup_kinds ?? []) as string[]).map((k) => FOLLOWUP_KIND_LABEL[k as FollowupKind]?.label ?? k).join("・")}`, ...(camp.followup_not_talked ? ["まだ電話でお話しできていない人だけ"] : [])] : []),
    ...describeFilter(c.filter),
  ];
  const rounds = (roundsRaw ?? []) as { day: string; sent: number; failed: number }[];
  return (
    <>
      <PageHeader
        title={c.name}
        description={camp?.followup ? "追いかけSMS（DMに反応した人へ・Android 端末から送信）" : isSms ? "SMS（Android 端末から送信）" : `メール・件名：${c.subject}`}
        actions={<><DmStatusBadge row={c} /><Link href="/dm" className="text-sm text-slate-500 hover:text-accent-blue">一覧へ戻る</Link></>}
      />
      <PageBody className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>配信の進み具合</CardTitle>
            <span className="tabular text-xs text-slate-500">今日あと {fmtNum(room)} {isSms ? "件（全端末）" : "通"}送れます</span>
          </CardHeader>
          <CardContent className="space-y-4">
            <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5" data-testid="dm-progress">
              {([
                ["配信対象者数", pg.target, "dm-target", "条件に合った人（作成時に確定）"],
                ["配信済み人数", pg.sent, "dm-sent", "送信に成功した人"],
                ["残り配信可能人数", pg.remaining, "dm-remaining", pg.unsendable ? `送れない ${fmtNum(pg.unsendable)} 人を除く` : "対象者数 − 配信済み"],
                ["配信失敗人数", pg.failed, "dm-failed", pg.failed ? `うち再送できる ${fmtNum(pg.failedRetryable)} 人` : "—"],
              ] as const).map(([label, v, tid, sub]) => (
                <div key={label} className="rounded-lg border border-border bg-white p-3">
                  <dt className="text-xs font-medium text-slate-500">{label}</dt>
                  <dd className="tabular mt-1 text-2xl font-semibold tracking-tight" data-testid={tid}>{fmtNum(v)}<span className="ml-0.5 text-sm font-normal text-slate-500">人</span></dd>
                  <p className="mt-0.5 text-xs text-slate-500">{sub}</p>
                </div>
              ))}
              <div className="col-span-2 rounded-lg border border-border bg-white p-3 sm:col-span-1">
                <dt className="text-xs font-medium text-slate-500">配信ステータス</dt>
                <dd className="mt-1.5" data-testid="dm-status"><DmStatusBadge row={c} /></dd>
                <p className="mt-1 text-xs text-slate-500">{c.lastSentAt ? `最終送信 ${fmtDateTime(c.lastSentAt)}` : "まだ送っていません"}</p>
              </div>
            </dl>
            <div>
              <div className="h-2 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-label="配信の進み具合" aria-valuemin={0} aria-valuemax={pg.target} aria-valuenow={pg.sent}>
                <div className="h-full rounded-full bg-primary" style={{ width: `${(pg.rate ?? 0) * 100}%` }} />
              </div>
              <p className="tabular mt-1 text-xs text-slate-500">{pg.rate === null ? "対象者がいません" : `${fmtPct(pg.rate)} 送信済み（${DM_STATE_LABEL[pg.state]}）`}</p>
            </div>
            <div className="text-sm">
              <p className="text-xs font-medium text-slate-500">絞り込み条件</p>
              {conditions.length ? (
                <ul className="mt-1 flex flex-wrap gap-1.5" data-testid="dm-conditions">
                  {conditions.map((t) => <li key={t} className="rounded-md bg-slate-100 px-2 py-0.5 text-xs text-slate-700">{t}</li>)}
                </ul>
              ) : <p className="mt-1 text-xs text-slate-600">条件なし（送れる人全員）</p>}
            </div>
            {addable > 0 && c.targetCount < 30000 ? <DmExtendButton id={c.id} addable={Math.min(addable, 30000 - c.targetCount)} /> : null}
            <DmSendPanel id={c.id} channel={c.channel} status={c.status} queued={c.queued} failedRetryable={c.failedRetryable} sentSoFar={c.sent + c.failed} roomToday={room} senderOk={canSend} templates={camp?.followup ? [] : templates}
              campaignBody={c.body} senderName={String(s.sender_name ?? "")} origin={origin} />
            {rounds.length ? (
              <details className="rounded-md border border-border p-3 text-sm" open={rounds.length > 1}>
                <summary className="cursor-pointer text-xs font-medium text-slate-600">日ごとの送信（{fmtNum(rounds.length)}日）</summary>
                <ul className="mt-2 grid grid-cols-1 gap-1 text-xs sm:grid-cols-2">
                  {rounds.map((r) => <li key={r.day} className="tabular flex justify-between rounded bg-slate-50 px-2 py-1"><span>{r.day.replaceAll("-", "/")}</span><span>成功 {fmtNum(r.sent)} 人{r.failed ? `・失敗 ${fmtNum(r.failed)} 人` : ""}</span></li>)}
                </ul>
              </details>
            ) : null}
            {/* SMS の送信中の配信は、送信欄で選んだ文面（A・B…）を送信欄の中で見せる（P2-DM-20） */}
            {!isSms || c.status === "done" || c.status === "paused" ? (
              <details className="rounded-md border border-border bg-slate-50 p-3 text-sm">
                <summary className="cursor-pointer text-xs font-medium text-slate-600">本文を確認</summary>
                <p className="mt-2 whitespace-pre-wrap text-slate-700">{c.body}</p>
              </details>
            ) : null}
          </CardContent>
        </Card>

        <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
          <StatTile label="開封（専用ページを見た）" value={c.sent ? fmtNum(c.opened) : "未計測"} sub={c.sent ? `開封率 ${sentPct(c.opened)}` : undefined} testId="dm-opened" />
          <StatTile label="予約・電話希望" value={c.sent ? fmtNum(c.callWanted) : "未計測"} sub={c.sent ? `うち日時の予約 ${fmtNum(c.booked)}・反応率 ${sentPct(c.callWanted)}` : undefined} testId="dm-call-wanted" />
          <StatTile label="返信あり（要確認）" value={c.sent ? fmtNum(c.replied) : "未計測"} />
          <StatTile label="今は不要" value={c.sent ? fmtNum(c.notInterested) : "未計測"} />
          <StatTile label="配信停止" value={c.sent ? fmtNum(c.optOut) : "未計測"} />
        </div>

        {showPatterns ? (
          <Card>
            <CardHeader><CardTitle>パターン別の反応</CardTitle><span className="text-xs text-slate-500">送った人数が少ないうちは差が偶然のこともあります（目安：各 300 人以上）</span></CardHeader>
            <CardContent className="overflow-x-auto p-0">
              <table className="w-full min-w-[560px] text-sm" data-testid="dm-pattern-stats">
                <thead className="bg-slate-50 text-xs text-slate-500">
                  <tr><th className="px-4 py-2 text-left font-medium">パターン</th><th className="px-3 py-2 text-right font-medium">送信</th><th className="px-3 py-2 text-right font-medium">開いた</th><th className="px-3 py-2 text-right font-medium">予約・電話希望</th><th className="px-3 py-2 text-right font-medium">返信</th><th className="px-4 py-2 text-right font-medium">停止</th></tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {patternRows.map((p) => {
                    const pct = (n: number) => (p.sent ? fmtPct(ratio(n, p.sent)) : "—（未計測）");
                    return (
                      <tr key={p.label ?? "_body"}>
                        <td className="px-4 py-2">{p.label ?? "配信の本文"}</td>
                        <td className="tabular px-3 py-2 text-right">{fmtNum(p.sent)}</td>
                        <td className="tabular px-3 py-2 text-right">{fmtNum(p.opened)}<span className="ml-1 text-xs text-slate-500">{pct(p.opened)}</span></td>
                        <td className="tabular px-3 py-2 text-right font-medium">{fmtNum(p.booked)}<span className="ml-1 text-xs font-normal text-slate-500">{pct(p.booked)}</span></td>
                        <td className="tabular px-3 py-2 text-right">{fmtNum(p.replied)}</td>
                        <td className="tabular px-4 py-2 text-right">{fmtNum(p.optOut)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </CardContent>
          </Card>
        ) : null}

        <Card>
          <CardHeader><CardTitle>ページを開いた人を架電する担当</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            <DmCallerPanel id={c.id} callerId={(camp?.caller_id as string | null) ?? null} callers={(callers ?? []) as { id: string; name: string }[]} />
            <p className="text-xs text-slate-500">専用ページを開いた人・予約した人・SMSで返信した人は、この担当の架電センターに自動で並びます（予約した人は予約時刻から）。</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>専用ページのデザイン</CardTitle></CardHeader>
          <CardContent>
            <DmLpVariant id={c.id} variant={(camp?.lp_variant as number | null) === 3 ? 3 : (camp?.lp_variant as number | null) === 2 ? 2 : 1} />
            {isSms && templates.some((t) => t.lpVariant) ? <p className="mt-2 text-xs text-slate-500">送信欄で A・B などのパターンを選んで送った人は、その定型文で決めた専用ページを見ます。</p> : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>反応した人・専用ページを見た人</CardTitle>
            <div className="flex flex-wrap gap-2"><Link href="/dm/new?followup=1" className="inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-white px-3 text-xs font-medium text-primary hover:bg-slate-50"><MessageSquareReply className="size-4" /> 追いかけSMSを送る</Link><Link href="/call-lists/new?from=dm" className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-white hover:bg-primary/90"><ListPlus className="size-4" /> この人たちで架電リストを作成</Link></div>
          </CardHeader>
          <CardContent className="p-0">
            {!responders.length ? (
              <EmptyState title="まだ反応はありません" description={c.sent ? (isSms ? "専用ページが開かれるか SMS に返信があると、ここに表示されます" : "専用ページが開かれると、ここに表示されます") : "送信すると、反応がここに表示されます"} />
            ) : (
              <Table>
                <THead><tr><TH>氏名</TH><TH>反応</TH><TH>予約日時・希望</TH><TH>転職の時期・ご本人のメモ</TH><TH>地域</TH><TH>ページ閲覧</TH><TH>担当</TH></tr></THead>
                <TBody>
                  {responders.map((r) => (
                    <TR key={r.contactId}>
                      <TD><Link href={`/contacts/${r.contactId}`} className="font-medium hover:text-accent-blue">{r.name}</Link></TD>
                      <TD>{r.response === "call_wanted" ? <Badge tone="emerald">{r.bookedSlot ? "予約" : "電話希望"}</Badge> : r.response === "replied" ? <Badge tone="amber">{DM_RESPONSE_LABEL[r.response]}</Badge> : r.response === "opened" ? <Badge tone="blue">ページを見た</Badge> : <Badge>{DM_RESPONSE_LABEL[r.response]}</Badge>}</TD>
                      <TD className="max-w-60 text-xs">
                        {r.bookedSlot ? <span className="tabular font-semibold text-primary">{fmtDateTime(r.bookedSlot)}</span> : r.preferredTime ? PREFERRED_TIME_LABEL[r.preferredTime] : null}
                        {r.replyText ? <span className="block truncate text-slate-600" title={r.replyText}>「{r.replyText}」</span> : null}
                        {!r.bookedSlot && !r.preferredTime && !r.replyText ? "—" : null}
                      </TD>
                      <TD className="max-w-72 text-xs">
                        {r.careerTiming ? <span className="block">{CAREER_TIMING_LABEL[r.careerTiming]}</span> : null}
                        {r.customerNote ? <span className="block truncate text-slate-600" title={r.customerNote}>「{r.customerNote}」</span> : null}
                        {!r.careerTiming && !r.customerNote ? "—" : null}
                      </TD>
                      <TD className="text-xs">{r.pref ?? "—"}</TD>
                      <TD className="tabular text-xs">{r.openedAt ? <>{fmtDateTime(r.openedAt)}{r.openCount > 1 ? <span className="ml-1 text-slate-500">（{fmtNum(r.openCount)}回）</span> : null}</> : "—"}</TD>
                      <TD className="text-xs">{r.assignee ?? (r.response === "call_wanted" || r.response === "opened" ? <span className="text-amber-700">未割当</span> : "—")}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </CardContent>
        </Card>
      </PageBody>
    </>
  );
}
