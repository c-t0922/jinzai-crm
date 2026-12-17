"use client";
import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, PhoneCall } from "lucide-react";
import { Button } from "@/components/ui/button";
import { INQUIRY_STATUS_LABEL, type InquiryStatus } from "@/lib/web-inquiry";
import { updateInquiry } from "@/server/domain/inquiries/actions";

/** 問い合わせ詳細の対応欄（担当する・連絡した・状況・メモ・担当の変更） */
export function InquiryActions(p: {
  id: string; status: InquiryStatus; assigneeId: string | null; responded: boolean; note: string; meId: string;
  users: { id: string; name: string }[] | null; contactId: string | null; callable: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [note, setNote] = useState(p.note);
  const run = (input: Parameters<typeof updateInquiry>[1], ok: string) =>
    start(async () => {
      const r = await updateInquiry(p.id, input);
      if (!r.ok) return void toast.error(r.error);
      toast.success(ok);
      router.refresh();
    });
  const mine = p.assigneeId === p.meId;
  return (
    <div className="space-y-3 text-sm">
      <div className="flex flex-wrap gap-2">
        {!p.assigneeId ? <Button size="sm" disabled={pending} onClick={() => run({ action: "take" }, "担当になりました")}>担当する</Button> : null}
        {!p.responded && (mine || !p.assigneeId || p.users) ? (
          <Button size="sm" variant="outline" disabled={pending} onClick={() => run({ action: "responded" }, "初回対応を記録しました")}>連絡した（初回対応）</Button>
        ) : null}
        {p.contactId && p.callable ? (
          <Link href={`/call-center?contact=${p.contactId}`} className="inline-flex h-8 items-center gap-1 rounded-md bg-primary px-2.5 text-xs font-medium text-white hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <PhoneCall className="size-3.5" aria-hidden /> 架電センターで開く
          </Link>
        ) : p.contactId ? <span className="text-xs text-amber-700">連絡の同意が無いため架電できません</span> : null}
        {pending ? <Loader2 className="size-4 animate-spin self-center text-slate-400" aria-hidden /> : null}
      </div>
      <label className="block space-y-1">
        <span className="text-xs text-slate-500">対応状況</span>
        <select value={p.status} disabled={pending} onChange={(e) => run({ action: "status", value: e.target.value as InquiryStatus }, "対応状況を変更しました")}
          className="h-9 w-full rounded-md border border-border bg-white px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {(Object.keys(INQUIRY_STATUS_LABEL) as InquiryStatus[]).map((k) => <option key={k} value={k}>{INQUIRY_STATUS_LABEL[k]}</option>)}
        </select>
      </label>
      {p.users ? (
        <label className="block space-y-1">
          <span className="text-xs text-slate-500">担当者（管理者・PM が変更）</span>
          <select value={p.assigneeId ?? ""} disabled={pending} onChange={(e) => run({ action: "assign", value: e.target.value }, "担当者を変更しました")}
            className="h-9 w-full rounded-md border border-border bg-white px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <option value="">未割当</option>
            {p.users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </label>
      ) : null}
      <label className="block space-y-1">
        <span className="text-xs text-slate-500">対応メモ（社内用・1,000文字まで）</span>
        <textarea value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} rows={4}
          className="w-full rounded-md border border-border bg-white p-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
      </label>
      <Button size="sm" variant="outline" disabled={pending || note === p.note} onClick={() => run({ action: "note", value: note }, "メモを保存しました")}>メモを保存</Button>
    </div>
  );
}
