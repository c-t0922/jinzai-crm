import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { MessageSquareReply, Plus } from "lucide-react";
import { requireUser } from "@/server/auth/session";
import { can } from "@/lib/permissions";
import { createSupabaseServer } from "@/lib/supabase/server";
import { PageBody, PageHeader } from "@/components/layout/page";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { EmptyState, ErrorState } from "@/components/states";
import { fmtDateTime, fmtNum, fmtPct, ratio } from "@/lib/format";
import { senderReady } from "@/lib/dm-email";
import { DmSettingsForm } from "@/features/dm/dm-settings-form";
import { DmBookingForm } from "@/features/dm/dm-booking-form";
import { DM_BOOKING_DEFAULT, type DmBooking } from "@/lib/dm-booking";
import { SmsInboundButton } from "@/features/dm/sms-inbound-button";
import { getSmsProvider } from "@/server/integrations/sms";
import { getStaffBusy } from "@/server/domain/dm/staff-busy";
import type { DmSettings } from "@/server/domain/dm/actions";
import { DmStatusBadge, type CampaignRow } from "@/features/dm/shared";
import { SmsTemplateManager } from "@/features/sms/sms-template-manager";
import { loadSmsTemplates } from "@/features/sms/templates-load";
import { headers } from "next/headers";

export const metadata: Metadata = { title: "DM配信" };
export const dynamic = "force-dynamic";

export default async function DmPage() {
  const me = await requireUser("dm.view");
  // 最高顧問責任者など閲覧のみの人には、配信ごとの集計だけを見せる（作成・設定・個人が分かる詳細は出さない）
  if (!can(me.roles, "dm.manage")) return <DmViewOnly />;
  const supabase = await createSupabaseServer();
  const [{ data: rows, error }, { data: rule }, { data: today }] = await Promise.all([
    supabase.rpc("dm_campaign_stats", { p_campaign: null }),
    supabase.from("call_rules").select("value").eq("key", "dm_settings").maybeSingle(),
    supabase.rpc("dm_sent_today"),
  ]);
  const [{ data: smsTodayRaw }, { data: webhook }, { data: bookingRule }] = await Promise.all([
    supabase.rpc("dm_sms_sent_today"),
    supabase.from("call_rules").select("value").eq("key", "dm_sms_webhook").maybeSingle(),
    supabase.from("call_rules").select("value").eq("key", "dm_booking").maybeSingle(),
  ]);
  const [templates, h] = await Promise.all([loadSmsTemplates(), headers()]);
  const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
  const booking: DmBooking = { ...DM_BOOKING_DEFAULT, ...((bookingRule?.value ?? {}) as Partial<DmBooking>) };
  const s = (rule?.value ?? {}) as Partial<DmSettings>;
  const settings: DmSettings = {
    sender_name: s.sender_name ?? "", sender_email: s.sender_email ?? "", sender_address: s.sender_address ?? "", sender_contact: s.sender_contact ?? "",
    daily_limit: s.daily_limit ?? 300, resend_interval_days: s.resend_interval_days ?? 30,
    sms_daily_limit_per_device: s.sms_daily_limit_per_device ?? 100, sms_interval_seconds: s.sms_interval_seconds ?? 30,
  };
  const smsProvider = getSmsProvider();
  const devices = smsProvider?.devices() ?? [];
  const smsToday = (smsTodayRaw ?? {}) as Record<string, number>;
  const inboundSet = !!(webhook?.value as { key_hash?: string } | undefined)?.key_hash;
  const ok = senderReady({ name: settings.sender_name, email: settings.sender_email, address: settings.sender_address, contact: settings.sender_contact });
  const smsSenderOk = !!(settings.sender_name.trim() && settings.sender_address.trim() && settings.sender_contact.trim());
  const list = (rows ?? []) as CampaignRow[];
  return (
    <>
      <PageHeader
        title="DM配信（メール・SMS）"
        description="まずメールかSMSで案内し、反応した人にだけ電話します"
        actions={<div className="flex flex-wrap gap-2"><Link href="/dm/new?followup=1" className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-white px-3.5 text-sm font-medium text-primary hover:bg-slate-50"><MessageSquareReply className="size-4" /> 反応した人に追いかけSMS</Link><Link href="/dm/new" className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3.5 text-sm font-medium text-white hover:bg-primary/90"><Plus className="size-4" /> 新しい配信</Link></div>}
      />
      <PageBody className="space-y-4">
        <ol className="grid grid-cols-1 gap-2 text-sm md:grid-cols-4">
          {["送る相手を決め、宛名入りの文面（スカウト風）で送る", "今回送る人数を決めて送信。残りは別の日に追加配信（全員に送ると配信完了）", "本人が専用ページを開く（＝開封）・カレンダーで電話の日時を予約", "予約・ページを見た人で架電リストを作り、架電センターで電話"].map((t, i) => (
            <li key={t} className="flex items-start gap-2 rounded-lg border border-border bg-white p-3">
              <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary text-xs font-semibold text-white">{i + 1}</span><span>{t}</span>
            </li>
          ))}
        </ol>

        <Card>
          <CardHeader>
            <CardTitle>配信一覧</CardTitle>
            <span className="tabular text-xs text-slate-500">今日のメール送信 {fmtNum(today as number | null)} / {fmtNum(settings.daily_limit)} 通</span>
          </CardHeader>
          <CardContent className="p-0">
            {error ? <ErrorState description="配信一覧を読み込めませんでした" /> : !list.length ? (
              <EmptyState title="配信はまだありません" description="「新しい配信」から送る相手と文面を決めてください" />
            ) : (
              <Table>
                <THead><tr><TH>配信名</TH><TH>種類</TH><TH>状態</TH><TH className="text-right">対象者</TH><TH className="text-right">配信済み</TH><TH className="text-right">残り</TH><TH className="text-right">失敗</TH><TH className="text-right">開封（ページ閲覧）</TH><TH className="text-right">開封率</TH><TH className="text-right">予約・電話希望</TH><TH className="text-right">反応率</TH><TH className="text-right">不要・配信停止</TH><TH>作成</TH></tr></THead>
                <TBody>
                  {list.map((c) => (
                    <TR key={c.id}>
                      <TD><Link href={`/dm/${c.id}`} className="font-medium hover:text-accent-blue">{c.name}</Link></TD>
                      <TD>{c.channel === "sms" ? <Badge tone="violet">SMS</Badge> : <Badge>メール</Badge>}</TD>
                      <TD><DmStatusBadge row={c} /></TD>
                      <TD className="tabular text-right">{fmtNum(c.targetCount)}</TD>
                      <TD className="tabular text-right">{fmtNum(c.sent)}</TD>
                      <TD className="tabular text-right font-medium">{fmtNum(c.remaining)}</TD>
                      <TD className="tabular text-right">{c.failed ? <span className="text-rose-700">{fmtNum(c.failed)}</span> : "0"}</TD>
                      <TD className="tabular text-right">{fmtNum(c.opened)}</TD>
                      <TD className="tabular text-right">{fmtPct(ratio(c.opened, c.sent))}</TD>
                      <TD className="tabular text-right font-semibold text-primary">{fmtNum(c.callWanted)}{c.replied ? <span className="ml-1 text-xs font-normal text-amber-700">＋返信{fmtNum(c.replied)}</span> : null}</TD>
                      <TD className="tabular text-right">{fmtPct(ratio(c.callWanted, c.sent))}</TD>
                      <TD className="tabular text-right">{fmtNum(c.optOut + c.notInterested)}</TD>
                      <TD className="tabular text-xs">{fmtDateTime(c.createdAt)}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>SMS を送る端末（Android）</CardTitle>
            {!smsProvider ? <Badge tone="rose">未設定</Badge> : smsProvider.live ? <Badge tone="emerald">{fmtNum(devices.length)}台 接続設定済み</Badge> : <Badge tone="amber">開発用（実際には送りません）</Badge>}
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {!smsProvider ? (
              <p className="text-slate-600">端末のアプリ（SMSGate）のユーザー名・パスワードが未設定です。設定手順に沿って Cloudflare の環境変数（Secret）<code>SMS_GATEWAY_ACCOUNTS</code> に入力してください。</p>
            ) : (
              <>
                <ul className="grid grid-cols-1 gap-2 md:grid-cols-2">
                  {devices.map((d) => (
                    <li key={d.key} className="flex items-center justify-between rounded-lg border border-border px-3 py-2">
                      <span>{d.label}</span>
                      <span className="tabular text-xs text-slate-500">今日 {fmtNum(smsToday[d.key] ?? 0)} / {fmtNum(settings.sms_daily_limit_per_device)} 通</span>
                    </li>
                  ))}
                </ul>
                <div className="flex flex-wrap items-center gap-2">
                  <SmsInboundButton />
                  <span className="text-xs text-slate-500">{inboundSet ? "返信の受け取りは設定済みです（端末を入れ替えたときはもう一度押してください）" : "SMS への返信（「はい」「停止」など）を CRM に取り込むために、最初に一度押してください"}</span>
                </div>
              </>
            )}
            <p className="text-xs text-slate-500">送信は 9〜20 時（日本時間）だけ。送信中は画面を開いたままにしてください（{fmtNum(settings.sms_interval_seconds)}秒おきに1台1通ずつ送ります）。</p>
          </CardContent>
        </Card>

        <Card id="sms-templates">
          <CardHeader>
            <CardTitle>SMS の定型文</CardTitle>
            <span className="text-xs text-slate-500">DM 配信の作成と「SMSのやり取り」の返信欄で、押すだけで本文に入ります</span>
          </CardHeader>
          <CardContent>
            <SmsTemplateManager templates={templates} senderName={settings.sender_name} origin={origin} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>専用ページの予約カレンダー</CardTitle>
            <span className="text-xs text-slate-500">DM のリンク先（お一人ずつの専用ページ）で選べる日時</span>
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-xs text-slate-500">予約が入った枠は「1枠に受ける人数」に達すると選べなくなります。予約した人は、その日時から架電センターに表示されます（架電リストに入っている場合）。</p>
            <Suspense fallback={<p className="text-xs text-slate-500">担当者の Google カレンダーとの連携を確認しています…</p>}>
              <StaffCalendarStatus daysAhead={booking.days_ahead} />
            </Suspense>
            <DmBookingForm initial={booking} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>送信者情報</CardTitle>
            {ok ? <Badge tone="emerald">設定済み</Badge> : smsSenderOk ? <Badge tone="amber">SMS のみ送信可（メールは送信元アドレスが未設定）</Badge> : <Badge tone="rose">未設定（送信できません）</Badge>}
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-xs text-slate-500">広告・宣伝のメール・SMS には、法律（特定電子メール法）で送信者名・住所・問い合わせ先・配信停止の方法の表示が必要です。メールは末尾に自動で入り、SMS は送信者名と「停止と返信」を本文に、住所・問い合わせ先をリンク先に表示します。</p>
            <DmSettingsForm initial={settings} />
          </CardContent>
        </Card>
      </PageBody>
    </>
  );
}

/** 閲覧のみ（最高顧問責任者）：配信一覧の数字だけ。詳細画面は反応した人の氏名が出るためリンクしない */
async function DmViewOnly() {
  const supabase = await createSupabaseServer();
  const { data: rows, error } = await supabase.rpc("dm_campaign_stats", { p_campaign: null });
  const list = (rows ?? []) as CampaignRow[];
  return (
    <>
      <PageHeader title="DM配信（メール・SMS）" description="配信ごとの送信数と反応（閲覧のみ）" actions={<Badge tone="slate">閲覧のみ</Badge>} />
      <PageBody>
        <Card>
          <CardHeader><CardTitle>配信一覧</CardTitle></CardHeader>
          <CardContent className="p-0">
            {error ? <ErrorState description="配信一覧を読み込めませんでした" /> : !list.length ? (
              <EmptyState title="配信はまだありません" />
            ) : (
              <Table>
                <THead><tr><TH>配信名</TH><TH>種類</TH><TH>状態</TH><TH className="text-right">対象者</TH><TH className="text-right">配信済み</TH><TH className="text-right">開封（ページ閲覧）</TH><TH className="text-right">開封率</TH><TH className="text-right">予約・電話希望</TH><TH className="text-right">反応率</TH><TH className="text-right">不要・配信停止</TH><TH>作成</TH></tr></THead>
                <TBody>
                  {list.map((c) => (
                    <TR key={c.id}>
                      <TD className="font-medium">{c.name}</TD>
                      <TD>{c.channel === "sms" ? <Badge tone="violet">SMS</Badge> : <Badge>メール</Badge>}</TD>
                      <TD><DmStatusBadge row={c} /></TD>
                      <TD className="tabular text-right">{fmtNum(c.targetCount)}</TD>
                      <TD className="tabular text-right">{fmtNum(c.sent)}</TD>
                      <TD className="tabular text-right">{fmtNum(c.opened)}</TD>
                      <TD className="tabular text-right">{fmtPct(ratio(c.opened, c.sent))}</TD>
                      <TD className="tabular text-right font-semibold text-primary">{fmtNum(c.callWanted)}</TD>
                      <TD className="tabular text-right">{fmtPct(ratio(c.callWanted, c.sent))}</TD>
                      <TD className="tabular text-right">{fmtNum(c.optOut + c.notInterested)}</TD>
                      <TD className="tabular text-xs">{fmtDateTime(c.createdAt)}</TD>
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

/** 担当者（西島さん）の Google カレンダーと連携して、埋まっている時間を専用ページに出さない設定の状態（P2-DM-15） */
async function StaffCalendarStatus({ daysAhead }: { daysAhead: number }) {
  const now = new Date();
  const r = await getStaffBusy(now.toISOString(), new Date(now.getTime() + daysAhead * 86_400_000).toISOString());
  const [tone, label, text] = r.ok && r.configured
    ? (["emerald", "連携中", `担当者の Google カレンダーで予定が入っている時間は、専用ページに出しません（今後 ${fmtNum(daysAhead)} 日の予定 ${fmtNum(r.busy.length)} 件）。`] as const)
    : !r.configured
      ? (["slate", "未設定", "担当者の Google カレンダーとは連携していません（受付枠を全部出します）。設定は docs/18 の「担当者の空き時間だけを出す」。"] as const)
      : (["rose", "確認できません", `担当者の Google カレンダーの空き状況を読めませんでした（${r.error ?? "エラー"}）。この間は受付枠を絞らずに全部出します。`] as const);
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-slate-50 px-3 py-2 text-xs text-slate-600" data-testid="dm-staff-calendar">
      <span className="font-medium text-slate-700">担当者の空き時間との連携</span>
      <Badge tone={tone}>{label}</Badge>
      <span>{text}</span>
    </div>
  );
}
