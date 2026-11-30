"use client";
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, MessageSquareReply } from "lucide-react";
import { Button } from "@/components/ui/button";
import { setupSmsInbound } from "@/server/domain/dm/actions";

export function SmsInboundButton() {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Button variant="outline" size="sm" disabled={pending} onClick={() => start(async () => {
      const r = await setupSmsInbound();
      if (!r.ok) return void toast.error(r.error);
      if (r.data.registered === r.data.total) toast.success(`${r.data.total}台すべてに返信の受け取りを設定しました`);
      else toast.error(`${r.data.total}台中 ${r.data.registered}台だけ設定できました。端末の電源・通信とアプリのクラウド接続を確認して、もう一度押してください`);
      router.refresh();
    })}>
      {pending ? <Loader2 className="animate-spin" /> : <MessageSquareReply />} 返信の受け取りを設定
    </Button>
  );
}
