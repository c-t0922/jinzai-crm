"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Pencil, Plus } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { fmtNum } from "@/lib/format";
import { CHANNEL_CATEGORY_LABEL, type ChannelCategory } from "@/lib/web-inquiry";
import { saveInquiryChannel, saveInquiryChannelCost } from "@/server/domain/inquiries/actions";

export type ChannelRow = {
  code: string; label: string; category: ChannelCategory; match_hosts: string[]; match_utm_sources: string[];
  sort_order: number; active: boolean; is_system: boolean;
};
export type CostRow = { channel_code: string; month: string; amount: number; note: string | null };

const splitList = (s: string) => s.split(/[\s,、]+/).map((x) => x.trim()).filter(Boolean);
const shiftMonth = (m: string, d: number) => {
  const [y, mo] = m.split("-").map(Number);
  const t = new Date(Date.UTC(y, mo - 1 + d, 1));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, "0")}`;
};

function ChannelDialog({ row, open, onClose, nextSort }: { row: ChannelRow | null; open: boolean; onClose: () => void; nextSort: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [f, setF] = useState(() => ({
    code: row?.code ?? "", label: row?.label ?? "", category: row?.category ?? ("social" as ChannelCategory),
    hosts: (row?.match_hosts ?? []).join(", "), utm: (row?.match_utm_sources ?? []).join(", "),
    sort: String(row?.sort_order ?? nextSort), active: row?.active ?? true,
  }));
  const save = () => start(async () => {
    const r = await saveInquiryChannel({ code: f.code, label: f.label, category: f.category, hosts: splitList(f.hosts), utmSources: splitList(f.utm), sortOrder: Number(f.sort) || 0, active: f.active });
    if (!r.ok) return void toast.error(r.error);
    toast.success(row ? "保存しました" : "経路を追加しました");
    onClose();
    router.refresh();
  });
  const sys = row?.is_system ?? false;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={row ? `経路「${row.label}」を編集` : "集客経路を追加"} description="分類は UTM の source と参照元のドメインが一致したときだけ行います（推測はしません）。">
        <div className="space-y-3 text-sm">
          <label className="block space-y-1"><span className="text-xs text-slate-500">コード（英小文字・数字・_。追加後は変更できません）</span>
            <Input value={f.code} disabled={!!row} onChange={(e) => setF({ ...f, code: e.target.value })} placeholder="例：line_ads" /></label>
          <label className="block space-y-1"><span className="text-xs text-slate-500">表示名</span><Input value={f.label} maxLength={40} onChange={(e) => setF({ ...f, label: e.target.value })} /></label>
          <label className="block space-y-1"><span className="text-xs text-slate-500">分類</span>
            <select value={f.category} disabled={sys} onChange={(e) => setF({ ...f, category: e.target.value as ChannelCategory })} className="h-9 w-full rounded-md border border-border bg-white px-2">
              {(Object.keys(CHANNEL_CATEGORY_LABEL) as ChannelCategory[]).filter((k) => sys || (k !== "direct" && k !== "unknown")).map((k) => <option key={k} value={k}>{CHANNEL_CATEGORY_LABEL[k]}</option>)}
            </select></label>
          <label className="block space-y-1"><span className="text-xs text-slate-500">参照元のドメイン（カンマ区切り。サブドメインも一致）</span>
            <Input value={f.hosts} onChange={(e) => setF({ ...f, hosts: e.target.value })} placeholder="例：chatgpt.com, chat.openai.com" /></label>
          <label className="block space-y-1"><span className="text-xs text-slate-500">utm_source（カンマ区切り・小文字で完全一致）</span>
            <Input value={f.utm} onChange={(e) => setF({ ...f, utm: e.target.value })} placeholder="例：chatgpt.com" /></label>
          <div className="flex items-center gap-4">
            <label className="flex items-center gap-2"><span className="text-xs text-slate-500">並び順</span><Input type="number" className="w-24" value={f.sort} onChange={(e) => setF({ ...f, sort: e.target.value })} /></label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={f.active} disabled={sys} onChange={(e) => setF({ ...f, active: e.target.checked })} /> 使う</label>
          </div>
          {sys ? <p className="text-xs text-amber-700">この経路は分類の決まりで使うため、分類の変更・停止はできません（表示名・並び順は変更できます）。</p> : null}
          <div className="flex justify-end"><Button size="sm" disabled={pending || !f.code || !f.label} onClick={save}>{pending ? <Loader2 className="animate-spin" /> : null} 保存</Button></div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function CostCell({ code, month, cost }: { code: string; month: string; cost: CostRow | undefined }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [v, setV] = useState(cost ? String(cost.amount) : "");
  const changed = v !== (cost ? String(cost.amount) : "");
  const save = () => start(async () => {
    const amount = v.trim() === "" ? null : Number(v.replace(/[,，円]/g, ""));
    if (amount !== null && (!Number.isInteger(amount) || amount < 0)) return void toast.error("0 以上の整数（円）で入力してください");
    const r = await saveInquiryChannelCost({ code, month, amount });
    if (!r.ok) return void toast.error(r.error);
    toast.success(amount === null ? "未入力に戻しました" : "保存しました");
    router.refresh();
  });
  return (
    <div className="flex items-center justify-end gap-1.5">
      <Input inputMode="numeric" value={v} onChange={(e) => setV(e.target.value)} placeholder="未入力" aria-label={`${code} の ${month} の費用（円）`} className="h-8 w-32 text-right tabular" />
      <span className="text-xs text-slate-500">円</span>
      <Button size="sm" variant="outline" disabled={pending || !changed} onClick={save}>{pending ? <Loader2 className="animate-spin" /> : "保存"}</Button>
    </div>
  );
}

export function ChannelAdmin({ channels, costs, month }: { channels: ChannelRow[]; costs: CostRow[]; month: string }) {
  const router = useRouter();
  const [edit, setEdit] = useState<ChannelRow | null>(null);
  const [adding, setAdding] = useState(false);
  const byCode = new Map(costs.map((c) => [c.channel_code, c]));
  const total = costs.reduce((s, c) => s + c.amount, 0);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1 text-sm" role="group" aria-label="費用の月">
          <Button size="sm" variant="outline" onClick={() => router.push(`/admin/inquiry-channels?month=${shiftMonth(month, -1)}`)}>前の月</Button>
          <span className="px-2 font-medium tabular">{month.replace("-", "年")}月の集客費用</span>
          <Button size="sm" variant="outline" onClick={() => router.push(`/admin/inquiry-channels?month=${shiftMonth(month, 1)}`)}>次の月</Button>
        </div>
        <span className="text-xs text-slate-500">入力済みの合計 {fmtNum(total)} 円。未入力の経路は KPI で「未計測」と表示します（0 円の経路は 0 と入力）。</span>
        <Button size="sm" className="ml-auto" onClick={() => setAdding(true)}><Plus /> 経路を追加</Button>
      </div>
      <div className="overflow-x-auto rounded-xl border border-border bg-white">
        <Table>
          <THead><tr><TH>経路</TH><TH>分類</TH><TH>分類の決まり（ドメイン／utm_source）</TH><TH>状態</TH><TH className="text-right">費用（{month}）</TH><TH /></tr></THead>
          <TBody>
            {channels.map((c) => (
              <TR key={c.code} data-testid="channel-row">
                <TD><div className="font-medium">{c.label}</div><code className="text-[11px] text-slate-500">{c.code}</code></TD>
                <TD><Badge tone={c.category === "generative_ai" ? "violet" : c.category === "existing" ? "navy" : "slate"}>{CHANNEL_CATEGORY_LABEL[c.category]}</Badge></TD>
                <TD className="max-w-80 text-xs text-slate-600">
                  {c.match_hosts.length ? <div className="truncate" title={c.match_hosts.join(", ")}>ドメイン：{c.match_hosts.join(", ")}</div> : null}
                  {c.match_utm_sources.length ? <div className="truncate" title={c.match_utm_sources.join(", ")}>utm_source：{c.match_utm_sources.join(", ")}</div> : null}
                  {!c.match_hosts.length && !c.match_utm_sources.length ? <span className="text-slate-400">{c.code === "direct" ? "参照元・UTM が無い流入" : c.code === "unknown" ? "流入の記録が無い問い合わせ" : c.code === "other" ? "どの経路にも当てはまらない参照元・UTM" : c.code === "housing_list" ? "kintone から取り込んだ住宅の反響リスト" : "本人の申告・手入力のみ"}</span> : null}
                </TD>
                <TD>{c.active ? <Badge tone="emerald">使用中</Badge> : <Badge tone="slate">停止</Badge>}</TD>
                <TD><CostCell key={`${c.code}:${month}`} code={c.code} month={month} cost={byCode.get(c.code)} /></TD>
                <TD className="text-right"><Button size="sm" variant="ghost" onClick={() => setEdit(c)} aria-label={`${c.label} を編集`}><Pencil /></Button></TD>
              </TR>
            ))}
          </TBody>
        </Table>
      </div>
      <p className="text-xs text-slate-500">
        分類の順番：① utm_source が一致 → ② 参照元のドメインが一致（長いドメインを優先。gemini.google.com は Google 自然検索ではなく Gemini）→ ③ 一致しない参照元・UTM は「その他」→
        ④ 参照元も UTM も無ければ本人の申告（フォームの「何で知りましたか」）→ ⑤ それも無ければ「直接アクセス」、流入の記録自体が無ければ「流入元不明」。
        過去の問い合わせの分類は、規則を変えても変わりません（届いた時点の規則で分類）。
      </p>
      {adding ? <ChannelDialog row={null} open onClose={() => setAdding(false)} nextSort={Math.max(0, ...channels.map((c) => c.sort_order)) + 10} /> : null}
      {edit ? <ChannelDialog key={edit.code} row={edit} open onClose={() => setEdit(null)} nextSort={0} /> : null}
    </div>
  );
}
