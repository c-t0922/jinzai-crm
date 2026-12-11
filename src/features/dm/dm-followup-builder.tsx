"use client";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Textarea } from "@/components/ui/input";
import { fmtNum } from "@/lib/format";
import { PLACEHOLDER_LAST_NAME, hasNamePlaceholder } from "@/lib/dm-email";
import { buildDmSms, SMS_BODY_MAX, smsSegments } from "@/lib/dm-sms";
import { FOLLOWUP_DEFAULT_KINDS, FOLLOWUP_KINDS, FOLLOWUP_KIND_LABEL, FOLLOWUP_TEMPLATES, type FollowupKind } from "@/lib/dm-followup";
import { cn } from "@/lib/utils";
import { GroupEditor, clean, type Group } from "@/features/call-lists/list-builder";
import { SmsTemplatePicker } from "@/features/sms/sms-template-picker";
import type { SmsTemplate } from "@/lib/sms-templates";
import { createFollowup, previewFollowup, type FollowupPreview } from "@/server/domain/dm/actions";

/** DM に反応した人へ追いかけの SMS をまとめて送る配信を作る（P2-DM-25） */
export function DmFollowupBuilder({ smsSenderOk, smsDailyLimit, senderName, origin, smsTemplates = [], followupDays }: {
  smsSenderOk: boolean; smsDailyLimit: number; senderName: string; origin: string; smsTemplates?: SmsTemplate[]; followupDays: number;
}) {
  const router = useRouter();
  const [kinds, setKinds] = useState<FollowupKind[]>(FOLLOWUP_DEFAULT_KINDS);
  const [notTalked, setNotTalked] = useState(true);
  const [group, setGroup] = useState<Group>({ op: "and", rules: [{ field: "area_pref", operator: "in", value: [] }] });
  const [tpl, setTpl] = useState(FOLLOWUP_TEMPLATES[0].key);
  const [body, setBody] = useState(FOLLOWUP_TEMPLATES[0].sms);
  const [name, setName] = useState("");
  const [preview, setPreview] = useState<FollowupPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const json = JSON.stringify(clean(group));
  const kindsKey = kinds.join(",");

  useEffect(() => {
    if (!kindsKey) return;
    const t = setTimeout(async () => {
      setLoading(true);
      const r = await previewFollowup(JSON.parse(json), kindsKey.split(",") as FollowupKind[], notTalked);
      setLoading(false);
      if (r.ok) {
        setPreview(r.data);
        setError(null);
      } else setError(r.error);
    }, 400);
    return () => clearTimeout(t);
  }, [json, kindsKey, notTalked]);

  const targets = kinds.length ? preview?.eligible ?? 0 : 0;
  const len = [...body].length;
  const nameOk = hasNamePlaceholder(body);
  const sample = buildDmSms({ body, lastName: "山田", senderName: senderName || "（送信者名）", origin, token: "x".repeat(10) });
  const toggle = (k: FollowupKind) => setKinds((v) => (v.includes(k) ? v.filter((x) => x !== k) : FOLLOWUP_KINDS.filter((x) => x === k || v.includes(x))));

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_340px]">
      <div className="space-y-4">
        <Card>
          <CardHeader><CardTitle>送る相手（DMへの反応）</CardTitle><span className="text-xs text-slate-500">配信停止・「今は不要」と答えた人には送りません</span></CardHeader>
          <CardContent className="space-y-3">
            <div className="grid gap-2 sm:grid-cols-2" role="group" aria-label="反応の種類">
              {FOLLOWUP_KINDS.map((k) => (
                <label key={k} className={cn("flex cursor-pointer items-start gap-2 rounded-md border px-3 py-2 text-sm", kinds.includes(k) ? "border-accent-blue bg-blue-50" : "border-border bg-white hover:bg-slate-50")}>
                  <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-primary)]" checked={kinds.includes(k)} onChange={() => toggle(k)} />
                  <span><span className="font-medium">{FOLLOWUP_KIND_LABEL[k].label}</span><span className="block text-xs text-slate-500">{FOLLOWUP_KIND_LABEL[k].hint}</span></span>
                </label>
              ))}
            </div>
            {!kinds.length ? <p role="alert" className="text-xs text-rose-600">送る相手の反応を1つ以上選んでください。</p> : null}
            <label className="flex cursor-pointer items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5 size-4" checked={notTalked} onChange={(e) => setNotTalked(e.target.checked)} />
              <span>まだ電話でお話しできていない人だけ<span className="block text-xs text-slate-500">DMを送ったあとに電話がつながった人は除きます</span></span>
            </label>
            <details className="rounded-md border border-border p-3">
              <summary className="cursor-pointer text-sm text-slate-600">さらに絞り込む（任意：地域・年齢など）</summary>
              <div className="mt-3"><GroupEditor group={group} onChange={setGroup} /></div>
            </details>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>SMS の内容</CardTitle><span className={cn("tabular text-xs", len > SMS_BODY_MAX ? "text-rose-600" : "text-slate-500")}>{len} / {SMS_BODY_MAX} 文字</span></CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="文面のひな形">
              <span className="text-xs text-slate-500">ひな形</span>
              {FOLLOWUP_TEMPLATES.map((t) => (
                <button key={t.key} type="button" role="radio" aria-checked={tpl === t.key} onClick={() => { setTpl(t.key); setBody(t.sms); }}
                  className={cn("rounded-full border px-3 py-1 text-xs", tpl === t.key ? "border-accent-blue bg-blue-50 text-accent-blue" : "border-border bg-white text-slate-600 hover:bg-slate-50")}>{t.label}</button>
              ))}
            </div>
            <SmsTemplatePicker templates={smsTemplates} selectedId={tpl.startsWith("saved:") ? tpl.slice(6) : null} manageHref="/dm#sms-templates"
              onPick={(t) => { setTpl(`saved:${t.id}`); setBody(t.body); }} />
            <Field label="本文" htmlFor="fu-body" hint={`${PLACEHOLDER_LAST_NAME} は相手の姓に置き換わります。専用ページ（面談担当・西島の紹介と日時の予約）へのリンク・「停止と返信」・送信者名は自動で末尾に付きます。`}>
              <Textarea id="fu-body" rows={5} required value={body} onChange={(e) => setBody(e.target.value)} />
            </Field>
            {nameOk ? null : <p role="alert" className="text-xs text-rose-600">宛名 {PLACEHOLDER_LAST_NAME} を本文に入れてください（相手の姓に置き換わります）。</p>}
            <div className="rounded-md border border-border bg-slate-50 p-3 text-sm">
              <p className="text-xs font-medium text-slate-600">受け取る人の見え方（例：山田様）・約{smsSegments(sample)}通分</p>
              <p className="mt-2 whitespace-pre-wrap break-all text-slate-700">{sample}</p>
            </div>
          </CardContent>
        </Card>
      </div>
      <div className="space-y-4">
        <Card>
          <CardHeader><CardTitle>対象者数</CardTitle>{loading ? <Loader2 className="size-4 animate-spin text-slate-400" /> : null}</CardHeader>
          <CardContent>
            {error ? <p role="alert" className="text-sm text-rose-600">{error}</p> : (
              <>
                <p className="text-xs text-slate-500">送れる人</p>
                <p className="tabular text-3xl font-semibold text-primary" data-testid="fu-eligible">{kinds.length ? fmtNum(preview?.eligible) : "0"}</p>
                <dl className="mt-3 grid grid-cols-[1fr_auto] gap-y-1 text-xs">
                  <dt className="text-slate-500">DMに反応した人（条件に一致）</dt><dd className="tabular text-right">{fmtNum(preview?.reacted)}</dd>
                  <dt className="text-slate-500">除外：選んでいない反応（予約済みなど）</dt><dd className="tabular text-right">{fmtNum(preview?.excludedOtherReaction)}</dd>
                  <dt className="text-slate-500">除外：電話でお話し済み</dt><dd className="tabular text-right">{fmtNum(preview?.excludedTalked)}</dd>
                  <dt className="text-slate-500">除外：配信停止・今は不要</dt><dd className="tabular text-right text-rose-700">{fmtNum(preview?.excludedOptOut)}</dd>
                  <dt className="text-slate-500">除外：許諾・架電禁止・携帯番号なし など</dt><dd className="tabular text-right">{fmtNum(preview?.excludedNotEligible)}</dd>
                  <dt className="text-slate-500">除外：{followupDays}日以内に追いかけ済み・送信待ち</dt><dd className="tabular text-right">{fmtNum(preview?.excludedRecent)}</dd>
                </dl>
              </>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>追いかけ配信を作成</CardTitle></CardHeader>
          <CardContent>
            <form className="space-y-3" onSubmit={(e) => {
              e.preventDefault();
              start(async () => {
                const r = await createFollowup({ name, body, filter: JSON.parse(json), kinds, notTalked });
                if (!r.ok) return void toast.error(r.error);
                toast.success("追いかけ配信を作成しました。次の画面で送信します");
                router.push(`/dm/${r.data}`);
              });
            }}>
              <Field label="配信名（社内用）" htmlFor="fu-name"><Input id="fu-name" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="例：12/11 追いかけ（未予約の方）" /></Field>
              <p className="rounded-md border border-border bg-slate-50 px-3 py-2 text-xs text-slate-600">
                {targets > smsDailyLimit ? `1日 ${fmtNum(smsDailyLimit)} 通までなので、約 ${fmtNum(Math.ceil(targets / smsDailyLimit))} 日に分けて送ります。` : "作成した後、次の画面で送る人数を決めて送信します。"}
                送る直前にもう一度確かめ、その間に予約した人・電話でお話しできた人・停止した人には送りません。
              </p>
              {!smsSenderOk ? <p role="alert" className="text-xs text-rose-600">送信者情報が未設定です。DM配信の画面で先に設定してください（作成はできますが送信できません）。</p> : null}
              <Button type="submit" className="w-full" disabled={pending || !name.trim() || !nameOk || !body.trim() || len > SMS_BODY_MAX || !kinds.length || targets === 0}>
                {pending ? <Loader2 className="animate-spin" /> : <Send />} {fmtNum(targets)} 人で追いかけ配信を作成
              </Button>
              <p className="text-xs text-slate-500">作成しただけでは送信されません。</p>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
