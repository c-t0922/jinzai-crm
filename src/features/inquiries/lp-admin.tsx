"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Copy, KeyRound, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { discardInquiryInbox, issueInquiryApiKey, retryInquiryInbox, revokeInquiryApiKey, saveInquiryRouting } from "@/server/domain/inquiries/actions";

/** API キーの発行（revokeId なし）／停止（revokeId あり） */
export function ApiKeyActions({ revokeId, label }: { revokeId?: string; label?: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("Codex HP");
  const [env, setEnv] = useState<"test" | "live">("test");
  const [key, setKey] = useState<string | null>(null);

  if (revokeId) {
    return (
      <Button size="sm" variant="outline" disabled={pending} onClick={() => {
        if (!window.confirm(`「${label}」のキーを停止しますか？このキーを使っている送信元からの問い合わせは受け付けなくなります（送信側は 401 を受け取り、再送の待ち行列に残ります）。`)) return;
        start(async () => {
          const r = await revokeInquiryApiKey(revokeId);
          if (!r.ok) return void toast.error(r.error);
          toast.success("キーを停止しました");
          router.refresh();
        });
      }}>停止</Button>
    );
  }

  const issue = () => start(async () => {
    const r = await issueInquiryApiKey({ label: name, environment: env });
    if (!r.ok) return void toast.error(r.error);
    setOpen(false);
    setKey(r.data.key);
    router.refresh();
  });

  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}><KeyRound /> キーを発行</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent title="API キーを発行" description="送信元（Codex で作るサイトのサーバー）ごとに発行してください。">
          <div className="space-y-3 text-sm">
            <label className="block space-y-1"><span className="text-xs text-slate-500">名前（見分け用）</span><Input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} /></label>
            <fieldset className="space-y-1">
              <legend className="text-xs text-slate-500">種類</legend>
              <label className="flex items-center gap-2"><input type="radio" name="env" checked={env === "test"} onChange={() => setEnv("test")} /> テスト用（顧客を作らない・通知しない）</label>
              <label className="flex items-center gap-2"><input type="radio" name="env" checked={env === "live"} onChange={() => setEnv("live")} /> 本番用</label>
            </fieldset>
            <div className="flex justify-end"><Button size="sm" disabled={pending || !name.trim()} onClick={issue}>{pending ? <Loader2 className="animate-spin" /> : null} 発行する</Button></div>
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={!!key} onOpenChange={(o) => !o && setKey(null)}>
        <DialogContent title="API キー（この 1 回だけ表示）" description="送信元サーバーの環境変数（例：IEGAO_CRM_API_KEY）に保存してください。HTML・ブラウザの JavaScript・GitHub には書かないでください。閉じると二度と表示されません。">
          <div className="space-y-3">
            <textarea readOnly value={key ?? ""} aria-label="API キー" onFocus={(e) => e.currentTarget.select()} className="h-20 w-full resize-none rounded-md border border-border bg-slate-50 p-2 font-mono text-xs" />
            <div className="flex justify-end">
              <Button size="sm" onClick={() => navigator.clipboard?.writeText(key ?? "").then(() => toast.success("コピーしました"), () => toast.error("コピーできませんでした。枠内を選択してコピーしてください"))}><Copy /> コピー</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function InboxActions({ id, canRetry }: { id: string; canRetry: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <div className="flex justify-end gap-1.5">
      {canRetry ? (
        <Button size="sm" disabled={pending} onClick={() => start(async () => {
          const r = await retryInquiryInbox(id);
          if (!r.ok) return void toast.error(r.error);
          toast.success("取り込みました");
          router.refresh();
        })}>再処理</Button>
      ) : null}
      <Button size="sm" variant="outline" disabled={pending} onClick={() => {
        if (!window.confirm("この受付を削除しますか？（送信側で直して再送済みの場合など。削除すると元に戻せません）")) return;
        start(async () => {
          const r = await discardInquiryInbox(id);
          if (!r.ok) return void toast.error(r.error);
          toast.success("削除しました");
          router.refresh();
        });
      }}>削除</Button>
    </div>
  );
}

export function RoutingForm({ users, assignees, slaMinutes }: { users: { id: string; name: string }[]; assignees: string[]; slaMinutes: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [sel, setSel] = useState<string[]>(assignees);
  const [sla, setSla] = useState(String(slaMinutes));
  const toggle = (id: string) => setSel((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  return (
    <div className="space-y-3 text-sm">
      <fieldset>
        <legend className="mb-1 text-xs text-slate-500">担当候補（選んだ順に割り当て）</legend>
        <div className="flex flex-wrap gap-2">
          {users.map((u) => (
            <label key={u.id} className="flex items-center gap-1.5 rounded-md border border-border px-2 py-1">
              <input type="checkbox" checked={sel.includes(u.id)} onChange={() => toggle(u.id)} /> {u.name}
              {sel.includes(u.id) ? <span className="text-[10px] text-slate-500">#{sel.indexOf(u.id) + 1}</span> : null}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="flex items-center gap-2">
        <span className="text-xs text-slate-500">初回対応の目安</span>
        <Input type="number" min={5} max={1440} value={sla} onChange={(e) => setSla(e.target.value)} className="w-24" /> 分（超えた未対応を赤く表示）
      </label>
      <Button size="sm" disabled={pending} onClick={() => start(async () => {
        const r = await saveInquiryRouting({ assignees: sel, slaMinutes: Number(sla) });
        if (!r.ok) return void toast.error(r.error);
        toast.success("保存しました");
        router.refresh();
      })}>{pending ? <Loader2 className="animate-spin" /> : null} 保存</Button>
    </div>
  );
}
