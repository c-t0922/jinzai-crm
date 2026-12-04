import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requireUser } from "@/server/auth/session";
import { SmsInbox } from "@/features/sms/sms-inbox";
import { loadSmsInbox } from "@/features/sms/load";

export const metadata: Metadata = { title: "SMSのやり取り" };
export const dynamic = "force-dynamic";

/** 登録のない番号からの SMS（読むだけ。P2-DM-18） */
export default async function UnknownNumberThreadPage({ params }: { params: Promise<{ id: string }> }) {
  await requireUser("dm.manage");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const d = await loadSmsInbox({ message: id });
  return <SmsInbox threads={d.threads} listError={d.listError} selectedKey={`n/${id}`} thread={d.thread} senderName={d.senderName} />;
}
