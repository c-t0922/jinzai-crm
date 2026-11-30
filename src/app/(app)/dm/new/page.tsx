import type { Metadata } from "next";
import { requireUser } from "@/server/auth/session";
import { createSupabaseServer } from "@/lib/supabase/server";
import { PageBody, PageHeader } from "@/components/layout/page";
import { senderReady } from "@/lib/dm-email";
import { DmBuilder } from "@/features/dm/dm-builder";

export const metadata: Metadata = { title: "DM配信を作成" };

export default async function NewDmPage() {
  await requireUser("dm.manage");
  const supabase = await createSupabaseServer();
  const { data: rule } = await supabase.from("call_rules").select("value").eq("key", "dm_settings").maybeSingle();
  const s = (rule?.value ?? {}) as Record<string, string | number | undefined>;
  const ok = senderReady({ name: String(s.sender_name ?? ""), email: String(s.sender_email ?? ""), address: String(s.sender_address ?? ""), contact: String(s.sender_contact ?? "") });
  return (
    <>
      <PageHeader title="DM配信を作成" description="利用許諾が未確認の人・架電禁止の人・配信停止した人・最近送った人は自動で除外されます" />
      <PageBody><DmBuilder senderOk={ok} dailyLimit={Number(s.daily_limit ?? 300)} /></PageBody>
    </>
  );
}
