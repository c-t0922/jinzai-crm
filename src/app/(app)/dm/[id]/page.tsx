import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ListPlus } from "lucide-react";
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
import { DmCallerPanel } from "@/features/dm/dm-caller";
import { getSmsProvider } from "@/server/integrations/sms";
import { STATUS_BADGE, type CampaignRow } from "@/features/dm/shared";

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
  const [{ data: rows }, { data: resp }, { data: rule }, { data: today }, { data: smsTodayRaw }, { data: camp }, { data: callers }] = await Promise.all([
    supabase.rpc("dm_campaign_stats", { p_campaign: id }),
    supabase.rpc("dm_responders", { p_campaign: id, p_limit: 500 }),
    supabase.from("call_rules").select("value").eq("key", "dm_settings").maybeSingle(),
    supabase.rpc("dm_sent_today"),
    supabase.rpc("dm_sms_sent_today"),
    supabase.from("dm_campaigns").select("caller_id").eq("id", id).maybeSingle(),
    supabase.rpc("dm_callers"),
  ]);
  const c = ((rows ?? []) as CampaignRow[])[0];
  if (!c) notFound();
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
  return (
    <>
      <PageHeader
        title={c.name}
        description={isSms ? "SMS（Android 端末から送信）" : `メール・件名：${c.subject}`}
        actions={<>{STATUS_BADGE[c.status]}<Link href="/dm" className="text-sm text-slate-500 hover:text-accent-blue">一覧へ戻る</Link></>}
      />
      <PageBody className="space-y-4">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-7">
          <StatTile label="対象" value={fmtNum(c.targetCount)} sub={`送信待ち ${fmtNum(c.queued)}`} />
          <StatTile label="送信済み" value={fmtNum(c.sent)} sub={c.failed || c.skipped ? `失敗 ${fmtNum(c.failed)}・除外 ${fmtNum(c.skipped)}` : undefined} />
          <StatTile label="開封（専用ページを見た）" value={c.sent ? fmtNum(c.opened) : "未計測"} sub={c.sent ? `開封率 ${sentPct(c.opened)}` : undefined} testId="dm-opened" />
          <StatTile label="予約・電話希望" value={c.sent ? fmtNum(c.callWanted) : "未計測"} sub={c.sent ? `うち日時の予約 ${fmtNum(c.booked)}・反応率 ${sentPct(c.callWanted)}` : undefined} testId="dm-call-wanted" />
          <StatTile label="返信あり（要確認）" value={c.sent ? fmtNum(c.replied) : "未計測"} />
          <StatTile label="今は不要" value={c.sent ? fmtNum(c.notInterested) : "未計測"} />
          <StatTile label="配信停止" value={c.sent ? fmtNum(c.optOut) : "未計測"} />
        </div>

        <Card>
          <CardHeader><CardTitle>ページを開いた人を架電する担当</CardTitle></CardHeader>
          <CardContent className="space-y-2">
            <DmCallerPanel id={c.id} callerId={(camp?.caller_id as string | null) ?? null} callers={(callers ?? []) as { id: string; name: string }[]} />
            <p className="text-xs text-slate-500">専用ページを開いた人・予約した人・SMSで返信した人は、この担当の架電センターに自動で並びます（予約した人は予約時刻から）。</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>送信</CardTitle><span className="tabular text-xs text-slate-500">今日あと {fmtNum(room)} {isSms ? "件（全端末）" : "通"}送れます</span></CardHeader>
          <CardContent className="space-y-3">
            <DmSendPanel id={c.id} channel={c.channel} status={c.status} queued={c.queued} roomToday={room} senderOk={canSend} />
            <details className="rounded-md border border-border bg-slate-50 p-3 text-sm">
              <summary className="cursor-pointer text-xs font-medium text-slate-600">本文を確認</summary>
              <p className="mt-2 whitespace-pre-wrap text-slate-700">{c.body}</p>
            </details>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>反応した人・専用ページを見た人</CardTitle>
            <Link href="/call-lists/new?from=dm" className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-white hover:bg-primary/90"><ListPlus className="size-4" /> この人たちで架電リストを作成</Link>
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
