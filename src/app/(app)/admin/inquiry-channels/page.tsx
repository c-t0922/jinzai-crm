import type { Metadata } from "next";
import { requireUser } from "@/server/auth/session";
import { createSupabaseServer } from "@/lib/supabase/server";
import { PageBody, PageHeader } from "@/components/layout/page";
import { ErrorState } from "@/components/states";
import { todayJst } from "@/lib/format";
import { ChannelAdmin, type ChannelRow, type CostRow } from "@/features/inquiries/channel-admin";

export const metadata: Metadata = { title: "集客経路・集客費用" };
export const dynamic = "force-dynamic";

/** P4-07 集客経路マスタ（追加・分類の規則）と、経路ごとの月の集客費用 */
export default async function InquiryChannelsPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  await requireUser("admin.rules");
  const { month: m } = await searchParams;
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(m ?? "") ? m! : todayJst().slice(0, 7);
  const supabase = await createSupabaseServer();
  const [ch, costs] = await Promise.all([
    supabase.from("inquiry_channels").select("code,label,category,match_hosts,match_utm_sources,sort_order,active,is_system").order("sort_order"),
    supabase.from("inquiry_channel_costs").select("channel_code,month,amount,note").eq("month", month),
  ]);
  return (
    <>
      <PageHeader
        title="集客経路・集客費用"
        description="問い合わせの流入経路の一覧と分類の決まり、経路ごとの月の集客費用を管理します。新しい集客経路はここから追加できます。"
      />
      <PageBody className="max-w-6xl">
        {ch.error || costs.error ? (
          <ErrorState title="読み込めませんでした" description="時間をおいて再読み込みしてください" />
        ) : (
          <ChannelAdmin channels={(ch.data ?? []) as ChannelRow[]} costs={(costs.data ?? []) as CostRow[]} month={month} />
        )}
      </PageBody>
    </>
  );
}
