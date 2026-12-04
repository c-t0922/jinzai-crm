import type { Metadata } from "next";
import { requireUser } from "@/server/auth/session";
import { SmsInbox } from "@/features/sms/sms-inbox";
import { loadSmsInbox } from "@/features/sms/load";

export const metadata: Metadata = { title: "SMSのやり取り" };
export const dynamic = "force-dynamic";

/** SMS のやり取り（P2-DM-18）：お客様ごとの会話の一覧 */
export default async function MessagesPage() {
  await requireUser("callcenter.use");
  const d = await loadSmsInbox(null);
  return <SmsInbox threads={d.threads} listError={d.listError} selectedKey={null} thread={null} senderName={d.senderName} />;
}
