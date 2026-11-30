"use client";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Textarea } from "@/components/ui/input";
import { fmtNum } from "@/lib/format";
import { PLACEHOLDER_LAST_NAME, personalize } from "@/lib/dm-email";
import { GroupEditor, clean, type Group } from "@/features/call-lists/list-builder";
import { createCampaign, previewDm, type DmPreview } from "@/server/domain/dm/actions";

const DEFAULT_BODY = `${PLACEHOLDER_LAST_NAME}様

以前、住まいのご相談でお問い合わせいただき、ありがとうございました。

このたび、お仕事・転職のご相談を無料でお受けするサービスを始めました。
「今の仕事を続けるか迷っている」「収入を上げたい」など、どんなことでもかまいません。

ご興味があれば、下のボタンを押してください。担当者からお電話でご案内します。
（押していただいた方にだけお電話します）`;

export function DmBuilder({ senderOk, dailyLimit }: { senderOk: boolean; dailyLimit: number }) {
  const router = useRouter();
  const [group, setGroup] = useState<Group>({ op: "and", rules: [{ field: "area_pref", operator: "in", value: [] }] });
  const [preview, setPreview] = useState<DmPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [subject, setSubject] = useState("お仕事・転職の無料相談のご案内");
  const [body, setBody] = useState(DEFAULT_BODY);
  const [limit, setLimit] = useState(dailyLimit);
  const [pending, start] = useTransition();
  const json = JSON.stringify(clean(group));

  useEffect(() => {
    const t = setTimeout(async () => {
      setLoading(true);
      const r = await previewDm(JSON.parse(json));
      setLoading(false);
      if (r.ok) {
        setPreview(r.data);
        setError(null);
      } else setError(r.error);
    }, 500);
    return () => clearTimeout(t);
  }, [json]);

  const targets = Math.min(preview?.eligible ?? 0, limit || 0);

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_340px]">
      <div className="space-y-4">
        <Card>
          <CardHeader><CardTitle>送る相手の条件</CardTitle><span className="text-xs text-slate-500">利用許諾「許諾済」でメールがある人だけが対象です</span></CardHeader>
          <CardContent><GroupEditor group={group} onChange={setGroup} /></CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>メールの内容</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <Field label="件名" htmlFor="dm-subject"><Input id="dm-subject" required maxLength={120} value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>
            <Field label="本文" htmlFor="dm-body" hint={`${PLACEHOLDER_LAST_NAME} は相手の姓に置き換わります。「電話で話を聞きたい」ボタン・配信停止リンク・送信者情報は自動で末尾に付きます。`}>
              <Textarea id="dm-body" rows={12} required maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} />
            </Field>
            <details className="rounded-md border border-border bg-slate-50 p-3 text-sm">
              <summary className="cursor-pointer text-xs font-medium text-slate-600">受け取る人の見え方（例：山田様）</summary>
              <p className="mt-2 font-medium">{personalize(subject, "山田")}</p>
              <p className="mt-2 whitespace-pre-wrap text-slate-700">{personalize(body, "山田")}</p>
              <p className="mt-3 text-center"><span className="inline-block rounded-md bg-primary px-4 py-2 text-xs font-bold text-white">電話で詳しく話を聞きたい</span></p>
              <p className="mt-3 text-xs text-slate-500">送信者名・住所・問い合わせ先・配信停止リンク</p>
            </details>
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
                <p className="tabular text-3xl font-semibold text-primary" data-testid="dm-eligible">{fmtNum(preview?.eligible)}</p>
                <dl className="mt-3 grid grid-cols-[1fr_auto] gap-y-1 text-xs">
                  <dt className="text-slate-500">条件に一致</dt><dd className="tabular text-right">{fmtNum(preview?.matched)}</dd>
                  <dt className="text-slate-500">除外：利用許諾が未確認・不許諾</dt><dd className="tabular text-right text-violet-700">{fmtNum(preview?.excludedConsent)}</dd>
                  <dt className="text-slate-500">除外：架電禁止</dt><dd className="tabular text-right text-rose-700">{fmtNum(preview?.excludedSuppressed)}</dd>
                  <dt className="text-slate-500">除外：メールなし</dt><dd className="tabular text-right">{fmtNum(preview?.excludedNoEmail)}</dd>
                  <dt className="text-slate-500">除外：配信停止・最近送信済み・反応済み</dt><dd className="tabular text-right">{fmtNum(preview?.excludedOther)}</dd>
                </dl>
              </>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>配信を作成</CardTitle></CardHeader>
          <CardContent>
            <form className="space-y-3" onSubmit={(e) => {
              e.preventDefault();
              start(async () => {
                const r = await createCampaign({ name, subject, body, limit, filter: JSON.parse(json) });
                if (!r.ok) return void toast.error(r.error);
                toast.success("配信を作成しました。次の画面で送信します");
                router.push(`/dm/${r.data}`);
              });
            }}>
              <Field label="配信名（社内用）" htmlFor="dm-cname"><Input id="dm-cname" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="例：東京・30代・12月第1週" /></Field>
              <Field label="最大件数" htmlFor="dm-max" hint={`問い合わせが新しい人から順に選びます。1日 ${fmtNum(dailyLimit)} 通まで送れます`}>
                <Input id="dm-max" type="number" min={1} max={10000} value={limit} onChange={(e) => setLimit(Number(e.target.value))} />
              </Field>
              {!senderOk ? <p role="alert" className="text-xs text-rose-600">送信者情報が未設定です。DM配信の画面で先に設定してください（作成はできますが送信できません）。</p> : null}
              <Button type="submit" className="w-full" disabled={pending || !name.trim() || !subject.trim() || !body.trim() || targets === 0}>
                {pending ? <Loader2 className="animate-spin" /> : <Send />} {fmtNum(targets)} 人で配信を作成
              </Button>
              <p className="text-xs text-slate-500">作成しただけでは送信されません。</p>
            </form>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
