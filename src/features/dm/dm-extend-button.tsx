"use client";
import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { fmtNum } from "@/lib/format";
import { extendCampaign } from "@/server/domain/dm/actions";

/** 条件に合う、まだ対象に入っていない人を、この配信の対象に追加する（P2-DM-14） */
export function DmExtendButton({ id, addable }: { id: string; addable: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-blue-200 bg-blue-50 px-3 py-2 text-sm" data-testid="dm-extend">
      <span>この条件に合う、まだ送っていない人が <span className="tabular font-semibold">{fmtNum(addable)}</span> 人います。</span>
      <Button type="button" size="sm" disabled={pending} onClick={() => start(async () => {
        const r = await extendCampaign(id);
        if (!r.ok) return void toast.error(r.error);
        toast.success(r.data ? `${fmtNum(r.data)} 人を対象に追加しました。「追加配信」で送れます` : "追加できる人はいませんでした");
        router.refresh();
      })}>{pending ? <Loader2 className="animate-spin" /> : <UserPlus />} この配信の対象に追加</Button>
    </div>
  );
}
