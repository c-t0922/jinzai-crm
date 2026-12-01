"use client";
import { useState, useTransition } from "react";
import { Loader2, UserCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { setCampaignCaller } from "@/server/domain/dm/actions";

/** 配信の架電担当（専用ページを開いた人・予約した人を自動で割り当てる先）P2-DM-06 */
export function DmCallerPanel({ id, callerId, callers }: { id: string; callerId: string | null; callers: { id: string; name: string }[] }) {
  const [value, setValue] = useState(callerId ?? "");
  const [pending, start] = useTransition();
  const changed = value !== (callerId ?? "");
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => {
      e.preventDefault();
      start(async () => {
        const r = await setCampaignCaller(id, value || null);
        if (!r.ok) return void toast.error(r.error);
        toast.success(value ? `担当を設定しました（これまでに開いた人など ${r.data} 人を割り当てました）` : "担当を外しました（今後は自動で割り当てません）");
      });
    }}>
      <label htmlFor="dm-caller-edit" className="sr-only">架電する担当</label>
      <Select id="dm-caller-edit" className="w-56" value={value} onChange={(e) => setValue(e.target.value)}>
        <option value="">未設定（自動で割り当てない）</option>
        {callers.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
      </Select>
      <Button type="submit" size="sm" disabled={pending || !changed}>
        {pending ? <Loader2 className="animate-spin" /> : <UserCheck />} 担当を保存
      </Button>
    </form>
  );
}
