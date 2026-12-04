"use client";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { FlaskConical, Loader2, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { fmtNum } from "@/lib/format";
import { PLACEHOLDER_LAST_NAME, hasNamePlaceholder, personalize } from "@/lib/dm-email";
import { DM_TEMPLATES } from "@/lib/dm-templates";
import { buildDmSms, SMS_BODY_MAX, smsSegments } from "@/lib/dm-sms";
import { DM_MAX_TARGETS } from "@/lib/dm-progress";
import { cn } from "@/lib/utils";
import { GroupEditor, clean, type Group } from "@/features/call-lists/list-builder";
import { SmsTemplatePicker } from "@/features/sms/sms-template-picker";
import type { SmsTemplate } from "@/lib/sms-templates";
import { createCampaign, previewDm, sendTestDm, type DmChannel, type DmPreview } from "@/server/domain/dm/actions";

export function DmBuilder({ senderOk, smsSenderOk, dailyLimit, smsDailyLimit, senderName, origin, callers, smsTemplates = [] }: { smsTemplates?: SmsTemplate[]; senderOk: boolean; smsSenderOk: boolean; dailyLimit: number; smsDailyLimit: number; senderName: string; origin: string; callers: { id: string; name: string }[] }) {
  const router = useRouter();
  const [channel, setChannel] = useState<DmChannel>("sms");
  const [tpl, setTpl] = useState(DM_TEMPLATES[0].key);
  const [smsBody, setSmsBody] = useState(DM_TEMPLATES[0].sms);
  const [group, setGroup] = useState<Group>({ op: "and", rules: [{ field: "area_pref", operator: "in", value: [] }] });
  const [preview, setPreview] = useState<DmPreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [subject, setSubject] = useState(DM_TEMPLATES[0].subject);
  const [body, setBody] = useState(DM_TEMPLATES[0].email);
  const [callerId, setCallerId] = useState(callers.length === 1 ? callers[0].id : "");
  const [pending, start] = useTransition();
  const [testTo, setTestTo] = useState("");
  const [testName, setTestName] = useState("");
  const [testing, startTest] = useTransition();
  const json = JSON.stringify(clean(group));

  useEffect(() => {
    const t = setTimeout(async () => {
      setLoading(true);
      const r = await previewDm(JSON.parse(json), channel);
      setLoading(false);
      if (r.ok) {
        setPreview(r.data);
        setError(null);
      } else setError(r.error);
    }, 500);
    return () => clearTimeout(t);
  }, [json, channel]);

  // 条件に合う送れる人を全員、この配信の対象として確定する（何日かに分けて送り切る。P2-DM-14）
  const targets = preview?.eligible ?? 0;
  const tooMany = targets > DM_MAX_TARGETS;
  const perDay = channel === "sms" ? smsDailyLimit : dailyLimit;
  const isSms = channel === "sms";
  const smsSample = buildDmSms({ body: smsBody, lastName: "山田", senderName: senderName || "（送信者名）", origin, token: "x".repeat(10) });
  const smsLen = [...smsBody].length;
  const canSend = isSms ? smsSenderOk : senderOk;
  const nameOk = hasNamePlaceholder(isSms ? smsBody : body);
  const applyTemplate = (key: string) => {
    const t = DM_TEMPLATES.find((x) => x.key === key);
    if (!t) return;
    setTpl(key);
    setSmsBody(t.sms);
    setSubject(t.subject);
    setBody(t.email);
  };
  const templatePicker = (
    <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="文面のひな形">
      <span className="text-xs text-slate-500">ひな形</span>
      {DM_TEMPLATES.map((t) => (
        <button key={t.key} type="button" role="radio" aria-checked={tpl === t.key} onClick={() => applyTemplate(t.key)}
          className={cn("rounded-full border px-3 py-1 text-xs", tpl === t.key ? "border-accent-blue bg-blue-50 text-accent-blue" : "border-border bg-white text-slate-600 hover:bg-slate-50")}>{t.label}</button>
      ))}
    </div>
  );
  const nameWarning = nameOk ? null : <p role="alert" className="text-xs text-rose-600">宛名 {PLACEHOLDER_LAST_NAME} を本文に入れてください（相手の姓に置き換わります）。</p>;

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1fr_340px]">
      <div className="space-y-4">
        <div className="inline-flex rounded-lg border border-border bg-white p-1" role="radiogroup" aria-label="送る方法">
          {([["sms", "SMS（Android 端末から）"], ["email", "メール"]] as const).map(([v, l]) => (
            <button key={v} type="button" role="radio" aria-checked={channel === v} onClick={() => setChannel(v)}
              className={cn("rounded-md px-4 py-1.5 text-sm", channel === v ? "bg-primary text-white" : "text-slate-600 hover:bg-slate-50")}>{l}</button>
          ))}
        </div>
        <Card>
          <CardHeader><CardTitle>送る相手の条件</CardTitle><span className="text-xs text-slate-500">利用許諾「許諾済」で{isSms ? "携帯番号" : "メール"}がある人だけが対象です</span></CardHeader>
          <CardContent><GroupEditor group={group} onChange={setGroup} /></CardContent>
        </Card>
        <Card>
{isSms ? (
          <>
          <CardHeader><CardTitle>SMS の内容</CardTitle><span className={cn("tabular text-xs", smsLen > SMS_BODY_MAX ? "text-rose-600" : "text-slate-500")}>{smsLen} / {SMS_BODY_MAX} 文字</span></CardHeader>
          <CardContent className="space-y-3">
            {templatePicker}
            <SmsTemplatePicker templates={smsTemplates} selectedId={tpl.startsWith("saved:") ? tpl.slice(6) : null} manageHref="/dm#sms-templates"
              onPick={(t) => { setTpl(`saved:${t.id}`); setSmsBody(t.body); }} />
            <Field label="本文" htmlFor="dm-sms-body" hint={`${PLACEHOLDER_LAST_NAME} は相手の姓に置き換わります。一人ひとり専用のページ（カレンダーで日時を予約）へのリンク・「停止と返信」・送信者名は自動で末尾に付きます。`}>
              <Textarea id="dm-sms-body" rows={5} required value={smsBody} onChange={(e) => setSmsBody(e.target.value)} />
            </Field>
            {nameWarning}
            <div className="rounded-md border border-border bg-slate-50 p-3 text-sm">
              <p className="text-xs font-medium text-slate-600">受け取る人の見え方（例：山田様）・約{smsSegments(smsSample)}通分</p>
              <p className="mt-2 whitespace-pre-wrap break-all text-slate-700">{smsSample}</p>
              <p className="mt-2 text-xs text-slate-500">日本語の SMS は 70 文字を超えると分割されます。料金プランによっては分割した通数分の料金がかかります。</p>
            </div>
          </CardContent>
          </>
        ) : (
          <>
          <CardHeader><CardTitle>メールの内容</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {templatePicker}
            <Field label="件名" htmlFor="dm-subject"><Input id="dm-subject" required maxLength={120} value={subject} onChange={(e) => setSubject(e.target.value)} /></Field>
            <Field label="本文" htmlFor="dm-body" hint={`${PLACEHOLDER_LAST_NAME} は相手の姓に置き換わります。専用ページ（カレンダーで日時を予約）へのボタン・配信停止リンク・送信者情報は自動で末尾に付きます。`}>
              <Textarea id="dm-body" rows={12} required maxLength={4000} value={body} onChange={(e) => setBody(e.target.value)} />
            </Field>
            {nameWarning}
            <details className="rounded-md border border-border bg-slate-50 p-3 text-sm">
              <summary className="cursor-pointer text-xs font-medium text-slate-600">受け取る人の見え方（例：山田様）</summary>
              <p className="mt-2 font-medium">{personalize(subject, "山田")}</p>
              <p className="mt-2 whitespace-pre-wrap text-slate-700">{personalize(body, "山田")}</p>
              <p className="mt-3 text-center"><span className="inline-block rounded-md bg-primary px-4 py-2 text-xs font-bold text-white">専用ページ（招待状）を開く</span></p>
              <p className="mt-3 text-xs text-slate-500">送信者名・住所・問い合わせ先・配信停止リンク</p>
            </details>
          </CardContent>
          </>
        )}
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
                  <dt className="text-slate-500">除外：{isSms ? "携帯番号なし" : "メールなし"}</dt><dd className="tabular text-right">{fmtNum(preview?.excludedNoEmail)}</dd>
                  <dt className="text-slate-500">除外：名前が読めない（宛名を入れられない）</dt><dd className="tabular text-right">{fmtNum(preview?.excludedNoName ?? 0)}</dd>
                  <dt className="text-slate-500">除外：配信停止・最近送信済み・反応済み</dt><dd className="tabular text-right">{fmtNum(preview?.excludedOther)}</dd>
                </dl>
              </>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>テスト送信</CardTitle><span className="text-xs text-slate-500">自分あてに1通</span></CardHeader>
          <CardContent>
            <form className="space-y-3" onSubmit={(e) => {
              e.preventDefault();
              startTest(async () => {
                const r = await sendTestDm({ channel, to: testTo, lastName: testName, subject, body: isSms ? smsBody : body });
                if (!r.ok) return void toast.error(r.error);
                toast.success(r.data.live ? "テストを送信しました。届いたらリンクを開いて確認してください" : "テスト送信しました（開発環境のため実際には届きません）");
              });
            }}>
              <Field label="宛名に使う姓" htmlFor="dm-test-name"><Input id="dm-test-name" required maxLength={20} value={testName} onChange={(e) => setTestName(e.target.value)} placeholder="例：千葉" /></Field>
              <Field label={isSms ? "送り先の携帯番号" : "送り先のメールアドレス"} htmlFor="dm-test-to" hint="番号・アドレスは保存しません">
                <Input id="dm-test-to" required type={isSms ? "tel" : "email"} inputMode={isSms ? "tel" : "email"} autoComplete="off" maxLength={200} value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder={isSms ? "090-0000-0000" : "you@example.com"} />
              </Field>
              <Button type="submit" variant="outline" className="w-full" disabled={testing || !testTo.trim() || !testName.trim() || !nameOk}>
                {testing ? <Loader2 className="animate-spin" /> : <FlaskConical />} 今の文面でテスト送信
              </Button>
              <p className="text-xs text-slate-500">リンク先は本番と同じ専用ページです。テストなので開封・予約は記録されません（7日で無効）。</p>
            </form>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>配信を作成</CardTitle></CardHeader>
          <CardContent>
            <form className="space-y-3" onSubmit={(e) => {
              e.preventDefault();
              start(async () => {
                const r = await createCampaign({ channel, name, subject: isSms ? "" : subject, body: isSms ? smsBody : body, limit: DM_MAX_TARGETS, filter: JSON.parse(json), callerId: callerId || null });
                if (!r.ok) return void toast.error(r.error);
                toast.success("配信を作成しました。次の画面で送信します");
                router.push(`/dm/${r.data}`);
              });
            }}>
              <Field label="配信名（社内用）" htmlFor="dm-cname"><Input id="dm-cname" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} placeholder="例：東京・30代・12月第1週" /></Field>
              <div className="rounded-md border border-border bg-slate-50 px-3 py-2 text-sm" data-testid="dm-target-note">
                <p>配信対象者 <span className="tabular font-semibold">{loading ? "…" : fmtNum(targets)}</span> 人（条件に合う全員）</p>
                <p className="mt-0.5 text-xs text-slate-500">
                  {tooMany ? null : targets > perDay ? `1日 ${fmtNum(perDay)} 通までなので、約 ${fmtNum(Math.ceil(targets / perDay))} 日に分けて送ります。送った人には同じ配信を二度送りません。` : "作成した後、送る人数を決めて送信します。"}
                </p>
                {tooMany ? <p role="alert" className="mt-0.5 text-xs text-rose-600">1つの配信は {fmtNum(DM_MAX_TARGETS)} 人までです。都道府県などで絞ってください。</p> : null}
              </div>
              <Field label="ページを開いた人を架電する担当" htmlFor="dm-caller" hint="専用ページを開いた人・予約した人は、この担当の架電センターに自動で並びます（予約した人は予約時刻から）">
                <Select id="dm-caller" value={callerId} onChange={(e) => setCallerId(e.target.value)}>
                  <option value="">あとで決める（自動で割り当てない）</option>
                  {callers.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                </Select>
              </Field>
              {!canSend ? <p role="alert" className="text-xs text-rose-600">送信者情報が未設定です。DM配信の画面で先に設定してください（作成はできますが送信できません）。</p> : null}
              <Button type="submit" className="w-full" disabled={pending || !name.trim() || !nameOk || (isSms ? !smsBody.trim() || smsLen > SMS_BODY_MAX : !subject.trim() || !body.trim()) || targets === 0 || tooMany}>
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
