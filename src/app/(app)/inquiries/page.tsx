import type { Metadata } from "next";
import Link from "next/link";
import { requireUser } from "@/server/auth/session";
import { createSupabaseServer } from "@/lib/supabase/server";
import { PageBody, PageHeader } from "@/components/layout/page";
import { ErrorState } from "@/components/states";
import { InquiryList, type ChannelInfo, type InquiryFilter, type InquiryRow } from "@/features/inquiries/inquiry-list";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "新規反響（Web問い合わせ）" };
export const dynamic = "force-dynamic";

const TABS = [
  { key: "open", label: "未対応・対応中", status: "open", group: null },
  { key: "all", label: "すべて", status: null, group: null },
  { key: "organic", label: "新規オーガニック", status: null, group: "organic" },
  { key: "ai", label: "生成AI経由", status: null, group: "ai" },
  { key: "unknown", label: "直接・流入元不明", status: null, group: "unknown" },
  { key: "test", label: "テスト送信", status: null, group: null },
] as const;
type TabKey = (typeof TABS)[number]["key"];

/** 外部 HP・LP・記事メディアから届いた問い合わせ（P4-02）。既存住宅リストへの営業とは別に管理する */
export default async function InquiriesPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const me = await requireUser("inquiries.view");
  const { tab: t } = await searchParams;
  const tab: TabKey = TABS.some((x) => x.key === t) ? (t as TabKey) : "open";
  const def = TABS.find((x) => x.key === tab)!;
  const filter: InquiryFilter = { status: def.status, group: def.group, test: tab === "test" };
  const supabase = await createSupabaseServer();
  const [list, ch, rule] = await Promise.all([
    supabase.rpc("web_inquiry_list", { p_status: filter.status, p_group: filter.group, p_test: filter.test, p_before: null, p_before_id: null, p_limit: 50 }),
    supabase.from("inquiry_channels").select("code,label,category"),
    supabase.from("call_rules").select("value").eq("key", "web_inquiry_routing").maybeSingle(),
  ]);
  const channels: Record<string, ChannelInfo> = Object.fromEntries((ch.data ?? []).map((c) => [c.code, { label: c.label, category: c.category }]));
  const sla = Number((rule.data?.value as { sla_minutes?: number } | null)?.sla_minutes ?? 30);
  return (
    <>
      <PageHeader
        title="新規反響（Web問い合わせ）"
        description={`HP・LP・記事メディアから届いた問い合わせです。本人の希望する連絡手段・時間帯を確認して、${sla}分以内の初回対応を目安にしてください。`}
      />
      <PageBody className="space-y-3">
        <nav className="flex flex-wrap gap-1 border-b border-border" aria-label="問い合わせの絞り込み">
          {TABS.map((x) => (
            <Link key={x.key} href={`/inquiries?tab=${x.key}`} aria-current={x.key === tab ? "page" : undefined}
              className={cn("-mb-px border-b-2 px-3 py-2 text-sm", x.key === tab ? "border-accent-blue font-medium text-primary" : "border-transparent text-slate-500 hover:text-slate-800")}>
              {x.label}
            </Link>
          ))}
        </nav>
        {list.error ? (
          <ErrorState title="読み込めませんでした" description="時間をおいて再読み込みしてください" />
        ) : (
          <InquiryList rows={(list.data ?? []) as InquiryRow[]} channels={channels} filter={filter} slaMinutes={sla} at={new Date().toISOString()} meId={me.id} />
        )}
        <p className="text-xs text-slate-500">
          流入経路は、UTM・参照元のドメイン・本人の申告だけで分類しています（推測はしません）。参照元が記録されていない問い合わせは「直接アクセス」、流入の記録自体が無いものは「流入元不明」です。生成AIのアプリから来た人は参照元が残らないことがあり、その場合は直接アクセスに入ります。
        </p>
      </PageBody>
    </>
  );
}
