import type { Metadata } from "next";
import { headers } from "next/headers";
import { requireUser } from "@/server/auth/session";
import { createSupabaseServer } from "@/lib/supabase/server";
import { PageBody, PageHeader } from "@/components/layout/page";
import { senderReady } from "@/lib/dm-email";
import { DmBuilder } from "@/features/dm/dm-builder";
import { DmFollowupBuilder } from "@/features/dm/dm-followup-builder";
import { getSmsProvider } from "@/server/integrations/sms";
import { loadSmsTemplates } from "@/features/sms/templates-load";

export const metadata: Metadata = { title: "DM配信を作成" };

export default async function NewDmPage({ searchParams }: { searchParams: Promise<{ followup?: string }> }) {
  const followup = (await searchParams).followup === "1";
  await requireUser("dm.manage");
  const supabase = await createSupabaseServer();
  const [{ data: rule }, { data: callers }, smsTemplates] = await Promise.all([
    supabase.from("call_rules").select("value").eq("key", "dm_settings").maybeSingle(),
    supabase.rpc("dm_callers"),
    loadSmsTemplates(),
  ]);
  const s = (rule?.value ?? {}) as Record<string, string | number | undefined>;
  const str = (k: string) => String(s[k] ?? "");
  const ok = senderReady({ name: str("sender_name"), email: str("sender_email"), address: str("sender_address"), contact: str("sender_contact") });
  const smsOk = !!(str("sender_name").trim() && str("sender_address").trim() && str("sender_contact").trim());
  const devices = getSmsProvider()?.devices().length ?? 0;
  const h = await headers();
  const origin = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
  const smsDailyLimit = Math.max(devices, 1) * Number(s.sms_daily_limit_per_device ?? 100);
  if (followup) {
    return (
      <>
        <PageHeader title="反応した人に追いかけSMS" description="DMの専用ページを見た人・電話希望の人などに、もう一度SMSを送ります。配信停止・今は不要と答えた人・架電禁止の人には送りません" />
        <PageBody>
          <DmFollowupBuilder smsSenderOk={smsOk} smsDailyLimit={smsDailyLimit} senderName={str("sender_name")} origin={origin}
            smsTemplates={smsTemplates} followupDays={Math.max(Number(s.followup_interval_days ?? 7), 0)} />
        </PageBody>
      </>
    );
  }
  return (
    <>
      <PageHeader title="DM配信を作成" description="利用許諾が未確認の人・架電禁止の人・配信停止した人・最近送った人は自動で除外されます" />
      <PageBody>
        <DmBuilder senderOk={ok} smsSenderOk={smsOk} dailyLimit={Number(s.daily_limit ?? 300)}
          smsDailyLimit={smsDailyLimit} senderName={str("sender_name")} origin={origin}
          callers={(callers ?? []) as { id: string; name: string }[]} smsTemplates={smsTemplates} />
      </PageBody>
    </>
  );
}
