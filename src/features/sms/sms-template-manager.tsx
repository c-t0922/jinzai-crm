"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { PLACEHOLDER_LAST_NAME } from "@/lib/dm-email";
import { buildDmSms, smsSegments } from "@/lib/dm-sms";
import { LP_VARIANT_LABEL, SMS_TEMPLATE_BODY_MAX, SMS_TEMPLATE_LABEL_MAX, type SmsTemplate } from "@/lib/sms-templates";
import { deleteSmsTemplate, saveSmsTemplate } from "@/server/domain/sms/templates";
import { cn } from "@/lib/utils";

type Draft = { id: string | null; label: string; body: string; sortOrder: number; lpVariant: 1 | 2 | null };

/** DM で送ったときの通数（リンク・停止の案内・送信者名を付けた全体。姓は 3 文字で数える） */
function dmSegments(body: string, senderName: string, origin: string) {
  const full = buildDmSms({ body, lastName: "長谷川", senderName: senderName || "送信者名", origin, token: "x".repeat(24) });
  return { chars: [...full].length, segs: smsSegments(full) };
}

/** SMS の定型文の追加・編集・削除（P2-DM-19）。管理者・PM のみ */
export function SmsTemplateManager({ templates, senderName, origin }: { templates: SmsTemplate[]; senderName: string; origin: string }) {
  const router = useRouter();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [pending, start] = useTransition();
  const nextOrder = (templates.at(-1)?.sortOrder ?? 0) + 10;

  const save = () => {
    if (!draft) return;
    start(async () => {
      const r = await saveSmsTemplate({ id: draft.id, label: draft.label, body: draft.body, sortOrder: draft.sortOrder, lpVariant: draft.lpVariant });
      if (!r.ok) return void toast.error(r.error);
      toast.success("定型文を保存しました");
      setDraft(null);
      router.refresh();
    });
  };
  const remove = (t: SmsTemplate) => {
    start(async () => {
      const r = await deleteSmsTemplate(t.id);
      if (!r.ok) return void toast.error(r.error);
      toast.success(`「${t.label}」を削除しました`);
      if (draft?.id === t.id) setDraft(null);
      router.refresh();
    });
  };

  const form = draft ? (() => {
    const est = dmSegments(draft.body, senderName, origin);
    const len = [...draft.body].length;
    return (
      <form className="space-y-3 rounded-md border border-accent-blue/40 bg-blue-50/40 p-3" data-testid="sms-template-form"
        onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Field label="名前（選ぶときに表示）" htmlFor="tpl-label">
          <Input id="tpl-label" required maxLength={SMS_TEMPLATE_LABEL_MAX} value={draft.label} autoFocus
            onChange={(e) => setDraft({ ...draft, label: e.target.value })} placeholder="例：A（LP①）年収はまだ上がる" />
        </Field>
        <Field label="本文" htmlFor="tpl-body" hint={`${PLACEHOLDER_LAST_NAME} は相手の姓に置き換わります。DM では専用ページのリンク・停止の案内・送信者名が自動で後ろに付きます。`}>
          <Textarea id="tpl-body" rows={3} required maxLength={SMS_TEMPLATE_BODY_MAX} value={draft.body}
            onChange={(e) => setDraft({ ...draft, body: e.target.value })} />
        </Field>
        <Field label="このパターンで送った人に見せる専用ページ" htmlFor="tpl-lp" hint="配信の中でパターンを分けて送るとき（A・B）に使います">
          <Select id="tpl-lp" value={draft.lpVariant ?? ""} onChange={(e) => setDraft({ ...draft, lpVariant: e.target.value === "1" ? 1 : e.target.value === "2" ? 2 : null })}>
            <option value="">配信で選んだページのまま</option>
            <option value="1">LP①（年収はまだ上がる）</option>
            <option value="2">LP②（好きですか？慣れているだけですか？）</option>
          </Select>
        </Field>
        <p className={cn("text-xs tabular", est.segs > 2 ? "text-amber-700" : "text-slate-500")}>
          本文 {len}文字・DM で送ると全体で約{est.chars}文字＝{est.segs}通分{est.segs > 2 ? "（短くすると携帯会社に数えられる通数が減ります）" : ""}
        </p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => setDraft(null)} disabled={pending}>やめる</Button>
          <Button type="submit" disabled={pending || !draft.label.trim() || !draft.body.trim()}>保存</Button>
        </div>
      </form>
    );
  })() : null;

  return (
    <div className="space-y-3">
      {templates.length ? (
        <ul className="divide-y divide-border rounded-md border border-border" data-testid="sms-template-list">
          {templates.map((t) => {
            const est = dmSegments(t.body, senderName, origin);
            return (
              <li key={t.id} className="flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-start">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">{t.label}</p>
                  <p className="mt-0.5 whitespace-pre-wrap break-all text-sm text-slate-600">{t.body}</p>
                  <p className="mt-0.5 text-xs text-slate-500 tabular">本文 {[...t.body].length}文字・DM で約{est.segs}通分{t.lpVariant ? `・専用ページ ${LP_VARIANT_LABEL[t.lpVariant]}` : ""}</p>
                </div>
                <div className="flex shrink-0 gap-1.5">
                  <Button type="button" size="sm" variant="outline" disabled={pending} aria-label={`「${t.label}」を編集`}
                    onClick={() => setDraft({ id: t.id, label: t.label, body: t.body, sortOrder: t.sortOrder, lpVariant: t.lpVariant })}><Pencil aria-hidden />編集</Button>
                  <Button type="button" size="sm" variant="outline" disabled={pending} aria-label={`「${t.label}」を削除`}
                    className="text-rose-700" onClick={() => remove(t)}><Trash2 aria-hidden />削除</Button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : <p className="text-sm text-slate-500">定型文はまだありません。</p>}
      {form ?? (
        <Button type="button" variant="outline" onClick={() => setDraft({ id: null, label: "", body: `${PLACEHOLDER_LAST_NAME}様、`, sortOrder: nextOrder, lpVariant: null })} data-testid="sms-template-add">
          <Plus aria-hidden />定型文を追加
        </Button>
      )}
    </div>
  );
}
