import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { requireUser } from "@/server/auth/session";
import { createSupabaseServer } from "@/lib/supabase/server";
import { PageBody, PageHeader } from "@/components/layout/page";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { EmptyState, ErrorState } from "@/components/states";
import { fmtDateTime, fmtNum, fmtPct, ratio } from "@/lib/format";
import { senderReady } from "@/lib/dm-email";
import { DmSettingsForm } from "@/features/dm/dm-settings-form";
import type { DmSettings } from "@/server/domain/dm/actions";
import { STATUS_BADGE, type CampaignRow } from "@/features/dm/shared";

export const metadata: Metadata = { title: "DM配信" };

export default async function DmPage() {
  await requireUser("dm.manage");
  const supabase = await createSupabaseServer();
  const [{ data: rows, error }, { data: rule }, { data: today }] = await Promise.all([
    supabase.rpc("dm_campaign_stats", { p_campaign: null }),
    supabase.from("call_rules").select("value").eq("key", "dm_settings").maybeSingle(),
    supabase.rpc("dm_sent_today"),
  ]);
  const s = (rule?.value ?? {}) as Partial<DmSettings>;
  const settings: DmSettings = {
    sender_name: s.sender_name ?? "", sender_email: s.sender_email ?? "", sender_address: s.sender_address ?? "", sender_contact: s.sender_contact ?? "",
    daily_limit: s.daily_limit ?? 300, resend_interval_days: s.resend_interval_days ?? 30,
  };
  const ok = senderReady({ name: settings.sender_name, email: settings.sender_email, address: settings.sender_address, contact: settings.sender_contact });
  const list = (rows ?? []) as CampaignRow[];
  return (
    <>
      <PageHeader
        title="DM配信（メール）"
        description="まずメールで案内し、「電話で話を聞きたい」を押した人にだけ電話します"
        actions={<Link href="/dm/new" className="inline-flex h-9 items-center gap-1.5 rounded-md bg-primary px-3.5 text-sm font-medium text-white hover:bg-primary/90"><Plus className="size-4" /> 新しい配信</Link>}
      />
      <PageBody className="space-y-4">
        <ol className="grid grid-cols-1 gap-2 text-sm md:grid-cols-4">
          {["送る相手と文面を決める", "今日の分を送信（1日の上限まで）", "本人がメールのボタンで「電話希望」を押す", "電話希望の人で架電リストを作り、架電センターで電話"].map((t, i) => (
            <li key={t} className="flex items-start gap-2 rounded-lg border border-border bg-white p-3">
              <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary text-xs font-semibold text-white">{i + 1}</span><span>{t}</span>
            </li>
          ))}
        </ol>

        <Card>
          <CardHeader>
            <CardTitle>配信一覧</CardTitle>
            <span className="tabular text-xs text-slate-500">今日の送信 {fmtNum(today as number | null)} / {fmtNum(settings.daily_limit)} 通</span>
          </CardHeader>
          <CardContent className="p-0">
            {error ? <ErrorState description="配信一覧を読み込めませんでした" /> : !list.length ? (
              <EmptyState title="配信はまだありません" description="「新しい配信」から送る相手と文面を決めてください" />
            ) : (
              <Table>
                <THead><tr><TH>配信名</TH><TH>状態</TH><TH className="text-right">対象</TH><TH className="text-right">送信済み</TH><TH className="text-right">電話希望</TH><TH className="text-right">反応率</TH><TH className="text-right">不要・配信停止</TH><TH>作成</TH></tr></THead>
                <TBody>
                  {list.map((c) => (
                    <TR key={c.id}>
                      <TD><Link href={`/dm/${c.id}`} className="font-medium hover:text-accent-blue">{c.name}</Link></TD>
                      <TD>{STATUS_BADGE[c.status]}</TD>
                      <TD className="tabular text-right">{fmtNum(c.targetCount)}</TD>
                      <TD className="tabular text-right">{fmtNum(c.sent)}</TD>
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

        <Card>
          <CardHeader>
            <CardTitle>送信者情報</CardTitle>
            {ok ? <Badge tone="emerald">設定済み</Badge> : <Badge tone="rose">未設定（送信できません）</Badge>}
          </CardHeader>
          <CardContent className="space-y-3">
            <p className="text-xs text-slate-500">広告・宣伝のメールには、法律（特定電子メール法）で送信者名・住所・問い合わせ先・配信停止の方法の表示が必要です。ここで入力した内容がすべてのメールの末尾に自動で入ります。</p>
            <DmSettingsForm initial={settings} />
          </CardContent>
        </Card>
      </PageBody>
    </>
  );
}
