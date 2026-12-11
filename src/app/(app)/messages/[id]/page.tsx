import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireUser } from "@/server/auth/session";
import { can } from "@/lib/permissions";
import { SmsInbox } from "@/features/sms/sms-inbox";
import { loadSmsInbox } from "@/features/sms/load";

export const metadata: Metadata = { title: "SMSのやり取り" };
export const dynamic = "force-dynamic";

/** 1 人のお客様との SMS の会話（P2-DM-18） */
export default async function MessageThreadPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireUser("callcenter.use");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const d = await loadSmsInbox({ contact: id });
  return <SmsInbox threads={d.threads} listError={d.listError} selectedKey={id} thread={d.thread} senderName={d.senderName}
    templates={d.templates} lastName={d.lastName} canManageTemplates={can(me.roles, "dm.manage")} canReleaseOptOut={can(me.roles, "dm.manage")} />;
}
