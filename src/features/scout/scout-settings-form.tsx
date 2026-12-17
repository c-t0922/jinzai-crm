"use client";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, Plus, Save, Trash2, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EMPLOYMENT_TYPES, INCOME_BANDS } from "@/lib/import/normalize";
import { fmtNum } from "@/lib/format";
import {
  REGIONS, SIGNALS, SIGNAL_LABEL, buildScoutSms, smsCost, type ScoutSettings, type Signal, type Targeting,
} from "@/lib/scout";
import { previewScout, saveScoutSettings } from "@/server/domain/scout/actions";
import { cn } from "@/lib/utils";

export type TemplateOpt = { id: string; label: string; body: string; purpose: "dm" | "scout" | "voicemail" };
const WEEKDAYS = ["月", "火", "水", "木", "金", "土", "日"];

function Chip({ on, children, onClick, disabled }: { on: boolean; children: React.ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} aria-pressed={on} disabled={disabled}
      className={cn("h-8 rounded-md px-2.5 text-xs font-medium ring-1 ring-inset disabled:opacity-60",
        on ? "bg-primary text-white ring-primary" : "bg-white text-slate-700 ring-border hover:bg-slate-50")}>{children}</button>
  );
}

function Num({ id, value, onChange, min, max, disabled, suffix, className }: { id: string; value: number | null; onChange: (v: number | null) => void; min?: number; max?: number; disabled?: boolean; suffix?: string; className?: string }) {
  return (
    <div className="flex items-center gap-1.5">
      <Input id={id} inputMode="numeric" disabled={disabled} className={cn("tabular w-24 text-right", className)} value={value ?? ""}
        onChange={(e) => {
          const t = e.target.value.replace(/[^\d]/g, "");
          if (t === "") return onChange(null);
          const n = Number(t);
          onChange(Math.min(max ?? n, Math.max(min ?? 0, n)));
        }} />
      {suffix ? <span className="text-xs text-slate-500">{suffix}</span> : null}
    </div>
  );
}

/**
 * 朝のスカウトSMSの自動配信の設定（指示書 4・5・10・13・22 章）。変更・保存はシステム管理者だけ（PM は見るだけ）。
 * 配信のオン/オフ・一時停止・緊急停止はこの上のボタンで行う（保存しなくても効く）。
 */
export function ScoutSettingsForm({ initial, templates, canEdit, senderName, origin, voicemailCodes }: {
  initial: ScoutSettings; templates: TemplateOpt[]; canEdit: boolean; senderName: string; origin: string;
  voicemailCodes: { code: string; label: string }[];
}) {
  const router = useRouter();
  const [s, setS] = useState<ScoutSettings>(initial);
  const [pending, start] = useTransition();
  const [preview, setPreview] = useState<{ eligible: number; capped: boolean } | null>(null);
  const [previewing, startPreview] = useTransition();
  const [ov, setOv] = useState({ date: "", count: 0 });
  const t: Targeting = s.targeting ?? { prefs: [], ageMin: null, ageMax: null, employment: [], income: [], inquiryWithinDays: null, inquiryOlderDays: null };
  const setT = (p: Partial<Targeting>) => { setS({ ...s, targeting: { ...t, ...p } }); setPreview(null); };
  const dis = !canEdit;

  const scoutTpls = templates.filter((x) => x.purpose === "scout");
  const vmTpls = templates.filter((x) => x.purpose === "voicemail");
  const weightOf = (list: { id: string; weight: number }[], id: string) => list.find((w) => w.id === id)?.weight ?? 0;
  const setWeight = (list: { id: string; weight: number }[], id: string, w: number | null) => {
    const rest = list.filter((x) => x.id !== id);
    return w && w > 0 ? [...rest, { id, weight: w }] : rest;
  };
  const totalWeight = s.templates.reduce((a, b) => a + b.weight, 0);

  const sample = useMemo(() => {
    const first = scoutTpls.find((x) => weightOf(s.templates, x.id) > 0) ?? scoutTpls[0];
    if (!first) return null;
    const text = buildScoutSms({ body: first.body, lastName: "長谷川", fullName: "長谷川 大輔", origin, token: "x".repeat(10), serviceName: s.service_name, senderName: senderName || "送信者名" });
    return { label: first.label, text, ...smsCost(text, s.sms_unit_price) };
  }, [scoutTpls, s.templates, s.service_name, s.sms_unit_price, origin, senderName]);

  const rankOf = (sig: Signal): "S" | "A" | "B" | "C" => (s.rank_rules.S.includes(sig) ? "S" : s.rank_rules.A.includes(sig) ? "A" : s.rank_rules.B.includes(sig) ? "B" : "C");
  const setRank = (sig: Signal, r: "S" | "A" | "B" | "C") => {
    const rr = { ...s.rank_rules, S: s.rank_rules.S.filter((x) => x !== sig), A: s.rank_rules.A.filter((x) => x !== sig), B: s.rank_rules.B.filter((x) => x !== sig) };
    if (r !== "C") rr[r] = [...rr[r], sig];
    setS({ ...s, rank_rules: rr });
  };

  const save = () => start(async () => {
    if (s.templates.length === 0) return void toast.error("配信する文面（パターン）を 1 つ以上選んでください");
    const r = await saveScoutSettings(s);
    if (!r.ok) return void toast.error(r.error);
    toast.success("自動配信の設定を保存しました");
    router.refresh();
  });
  const runPreview = () => startPreview(async () => {
    const r = await previewScout(t);
    if (!r.ok) return void toast.error(r.error);
    setPreview(r.data);
  });

  return (
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); save(); }} data-testid="scout-settings">
      {!canEdit ? <p className="rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-600">設定の変更はシステム管理者だけができます（見るだけ）。</p> : null}

      <Card>
        <CardHeader><CardTitle>配信の時間と件数</CardTitle></CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <Field label="配信開始" htmlFor="sc-start"><Input id="sc-start" type="time" disabled={dis} value={s.start} onChange={(e) => setS({ ...s, start: e.target.value })} /></Field>
          <Field label="配信終了（この時刻までに送り終える）" htmlFor="sc-end"><Input id="sc-end" type="time" disabled={dis} value={s.end} onChange={(e) => setS({ ...s, end: e.target.value })} /></Field>
          <Field label="1日の配信件数" htmlFor="sc-count" hint="150 → 300・500・1,000 と増やせます">
            <Num id="sc-count" value={s.daily_count} min={0} max={5000} disabled={dis} suffix="件" onChange={(v) => setS({ ...s, daily_count: v ?? 0 })} />
          </Field>
          <Field label="配信間隔" htmlFor="sc-int" hint="0 秒＝終了時刻までに均等に送る（おすすめ）">
            <Num id="sc-int" value={s.interval_seconds} min={0} max={3600} disabled={dis} suffix="秒に1通" onChange={(v) => setS({ ...s, interval_seconds: v ?? 0 })} />
          </Field>
          <div className="md:col-span-2">
            <p className="mb-1 text-xs font-medium text-slate-600">配信曜日</p>
            <div className="flex flex-wrap gap-1">
              {WEEKDAYS.map((w, i) => (
                <Chip key={w} disabled={dis} on={s.weekdays.includes(i + 1)} onClick={() => setS({ ...s, weekdays: s.weekdays.includes(i + 1) ? s.weekdays.filter((x) => x !== i + 1) : [...s.weekdays, i + 1].sort() })}>{w}</Chip>
              ))}
            </div>
          </div>
          <Field label="メイン架電の時間帯" htmlFor="sc-cw1">
            <div className="flex items-center gap-1.5">
              <Input id="sc-cw1" type="time" disabled={dis} value={s.call_window.start} onChange={(e) => setS({ ...s, call_window: { ...s.call_window, start: e.target.value } })} />
              <span className="text-slate-400">〜</span>
              <Input aria-label="メイン架電の終了" type="time" disabled={dis} value={s.call_window.end} onChange={(e) => setS({ ...s, call_window: { ...s.call_window, end: e.target.value } })} />
            </div>
          </Field>
          <Field label="送りきれなかった人" htmlFor="sc-carry">
            <Select id="sc-carry" disabled={dis} value={s.carry_over ? "1" : "0"} onChange={(e) => setS({ ...s, carry_over: e.target.value === "1" })}>
              <option value="1">翌日の配信の先頭に回す</option>
              <option value="0">回さない（その日で打ち切る）</option>
            </Select>
          </Field>
          <Field label="留守電SMS・個別返信のために残す通数（端末1台あたり）" htmlFor="sc-reserve" className="md:col-span-2"
            hint="端末の1日の上限（DM配信の設定）から、この通数を残して朝の配信をします。0 だと朝の配信で上限を使い切ることがあります">
            <Num id="sc-reserve" value={s.reserve_per_device} min={0} max={500} disabled={dis} suffix="通" onChange={(v) => setS({ ...s, reserve_per_device: v ?? 0 })} />
          </Field>
          <div className="md:col-span-2">
            <p className="mb-1 text-xs font-medium text-slate-600">予約配信（特定の日だけ件数を変える・休む）</p>
            <ul className="space-y-1">
              {s.overrides.map((o) => (
                <li key={o.date} className="flex items-center gap-2 text-sm">
                  <span className="tabular">{o.date}</span><span className="text-slate-500">→</span><b className="tabular">{o.count === 0 ? "配信しない" : `${o.count}件`}</b>
                  {canEdit ? <button type="button" className="text-slate-400 hover:text-rose-600" aria-label={`${o.date} の予約を消す`} onClick={() => setS({ ...s, overrides: s.overrides.filter((x) => x.date !== o.date) })}><Trash2 className="size-3.5" /></button> : null}
                </li>
              ))}
            </ul>
            {canEdit ? (
              <div className="mt-1 flex items-center gap-1.5">
                <Input type="date" aria-label="予約する日" className="w-40" value={ov.date} onChange={(e) => setOv({ ...ov, date: e.target.value })} />
                <Num id="sc-ov" value={ov.count} min={0} max={5000} suffix="件（0＝休み）" onChange={(v) => setOv({ ...ov, count: v ?? 0 })} />
                <Button type="button" size="sm" variant="outline" disabled={!ov.date} onClick={() => { setS({ ...s, overrides: [...s.overrides.filter((x) => x.date !== ov.date), ov].sort((a, b) => a.date.localeCompare(b.date)) }); setOv({ date: "", count: 0 }); }}><Plus />追加</Button>
              </div>
            ) : null}
          </div>
          {s.daily_count > 150 ? (
            <p className="flex items-start gap-1.5 rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-800 md:col-span-2 xl:col-span-4">
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              今のスマホ方式は1台1日150通の設定です。{s.daily_count}件を送るには端末を増やすか、SMS配信会社の契約が必要です（足りない分は送れず、翌日に回ります）。
            </p>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>配信対象の抽出条件</CardTitle>
          <span className="text-xs text-slate-500">未配信・利用許諾あり・携帯番号あり・配信停止/興味なし/架電禁止でない・同じ番号に送っていない人から</span>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <p className="mb-1 text-xs font-medium text-slate-600">エリア（選ばなければ全国）</p>
            <div className="flex flex-wrap gap-1">
              {REGIONS.map((r) => {
                const on = r.prefs.every((p) => t.prefs.includes(p));
                return <Chip key={r.key} disabled={dis} on={on} onClick={() => setT({ prefs: on ? t.prefs.filter((p) => !r.prefs.includes(p)) : [...new Set([...t.prefs, ...r.prefs])] })}>{r.label}</Chip>;
              })}
            </div>
          </div>
          <div className="flex flex-wrap gap-6">
            <Field label="年齢" htmlFor="sc-age1">
              <div className="flex items-center gap-1.5">
                <Num id="sc-age1" value={t.ageMin} min={15} max={99} disabled={dis} onChange={(v) => setT({ ageMin: v })} className="w-16" />
                <span className="text-slate-400">〜</span>
                <Num id="sc-age2" value={t.ageMax} min={15} max={99} disabled={dis} suffix="歳" onChange={(v) => setT({ ageMax: v })} className="w-16" />
              </div>
            </Field>
            <Field label="反響時期（問い合わせが）" htmlFor="sc-inq1">
              <div className="flex items-center gap-1.5 text-xs text-slate-600">
                <Num id="sc-inq1" value={t.inquiryWithinDays} min={1} max={36500} disabled={dis} onChange={(v) => setT({ inquiryWithinDays: v })} className="w-20" />
                <span>日以内</span>
                <Num id="sc-inq2" value={t.inquiryOlderDays} min={0} max={36500} disabled={dis} onChange={(v) => setT({ inquiryOlderDays: v })} className="w-20" />
                <span>日より前</span>
              </div>
            </Field>
          </div>
          <div>
            <p className="mb-1 text-xs font-medium text-slate-600">職種（雇用形態）</p>
            <div className="flex flex-wrap gap-1">
              {Object.entries(EMPLOYMENT_TYPES).map(([k, l]) => <Chip key={k} disabled={dis} on={t.employment.includes(k)} onClick={() => setT({ employment: t.employment.includes(k) ? t.employment.filter((x) => x !== k) : [...t.employment, k] })}>{l}</Chip>)}
            </div>
          </div>
          <div>
            <p className="mb-1 text-xs font-medium text-slate-600">年収（本人申告の帯）</p>
            <div className="flex flex-wrap gap-1">
              {[...Object.entries(INCOME_BANDS), ["unknown", "不明"] as const].map(([k, l]) => <Chip key={k} disabled={dis} on={t.income.includes(k)} onClick={() => setT({ income: t.income.includes(k) ? t.income.filter((x) => x !== k) : [...t.income, k] })}>{l}</Chip>)}
            </div>
          </div>
          <div className="flex items-center gap-3 rounded-md bg-slate-50 px-3 py-2">
            <Button type="button" size="sm" variant="outline" onClick={runPreview} disabled={previewing}><Users />対象の人数を数える</Button>
            <span className="text-sm" data-testid="scout-preview">
              {preview ? <>今の条件で配信できる人：<b className="tabular">{fmtNum(preview.eligible)}{preview.capped ? "人以上" : "人"}</b>（1日 {s.daily_count}件なら約 {preview.capped ? "34日以上" : `${Math.ceil(preview.eligible / Math.max(1, s.daily_count))}日分`}）</> : <span className="text-slate-500">条件を変えたら押して確認できます</span>}
            </span>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>スカウトSMSの文面とABテストの割合</CardTitle><span className="text-xs text-slate-500">文面の追加・編集は「テンプレート」タブ</span></CardHeader>
        <CardContent className="space-y-3">
          <ul className="divide-y divide-border rounded-md border border-border">
            {scoutTpls.map((x) => {
              const w = weightOf(s.templates, x.id);
              return (
                <li key={x.id} className="flex items-center gap-3 px-3 py-2">
                  <div className="min-w-0 flex-1"><p className="text-sm font-medium">{x.label}</p><p className="truncate text-xs text-slate-500">{x.body.replace(/\n+/g, " ")}</p></div>
                  <Num id={`w-${x.id}`} value={w} min={0} max={100} disabled={dis} suffix="%" className="w-16" onChange={(v) => setS({ ...s, templates: setWeight(s.templates, x.id, v) })} />
                  <span className="tabular w-16 text-right text-xs text-slate-500">{totalWeight ? `約${Math.round((s.daily_count * w) / totalWeight)}件` : "—"}</span>
                </li>
              );
            })}
            {scoutTpls.length === 0 ? <li className="px-3 py-4 text-center text-sm text-slate-500">スカウト用の文面がありません</li> : null}
          </ul>
          <p className="text-xs text-slate-500">同じ人が2つのパターンに入ることはありません。割合は送った人数で自動調整します（例：A 50%・B 50% → 75件ずつ）。</p>
          {sample ? (
            <div className="rounded-md bg-slate-50 p-3">
              <p className="text-xs font-medium text-slate-600">実際に届く文面（{sample.label}、姓・URL を入れた後）</p>
              <pre className="mt-1 whitespace-pre-wrap font-sans text-sm text-slate-800">{sample.text}</pre>
              <p className="mt-1 text-xs text-slate-500" data-testid="scout-sample-cost">{sample.chars}文字・{sample.segments}通分（70文字で1通）{s.sms_unit_price > 0 ? `・1人あたり約${sample.yen}円・1日 ${s.daily_count}件で約${fmtNum(Math.round(sample.yen * s.daily_count))}円` : "・費用：端末方式は通信プランしだい"}</p>
            </div>
          ) : null}
          <div className="flex flex-wrap gap-6">
            <Field label="専用ページ（LP）" htmlFor="sc-lp">
              <Select id="sc-lp" disabled={dis} value={String(s.lp_variant)} onChange={(e) => setS({ ...s, lp_variant: e.target.value === "2" ? 2 : 1 })}>
                <option value="1">LP①（特別オファー型）</option><option value="2">LP②（問いかけ型）</option>
              </Select>
            </Field>
            <Field label="サービス名（{サービス名}に入る）" htmlFor="sc-svc"><Input id="sc-svc" disabled={dis} maxLength={30} value={s.service_name ?? ""} onChange={(e) => setS({ ...s, service_name: e.target.value })} /></Field>
            <Field label="1通（70文字）あたりの費用" htmlFor="sc-price" hint="配信会社と契約したら入れる（費用の目安に使う）"><Num id="sc-price" value={s.sms_unit_price} min={0} max={100} disabled={dis} suffix="円" onChange={(v) => setS({ ...s, sms_unit_price: v ?? 0 })} /></Field>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>留守電SMS（架電で「留守番電話」を押したときに自動で送る）</CardTitle></CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <Field label="留守電SMS" htmlFor="vm-on">
            <Select id="vm-on" disabled={dis} value={s.voicemail.enabled ? "1" : "0"} onChange={(e) => setS({ ...s, voicemail: { ...s.voicemail, enabled: e.target.value === "1" } })}>
              <option value="1">送る（1人1日1回まで）</option><option value="0">送らない</option>
            </Select>
          </Field>
          <div>
            <p className="mb-1 text-xs font-medium text-slate-600">送る架電結果</p>
            <div className="flex flex-wrap gap-1">
              {voicemailCodes.map((c) => <Chip key={c.code} disabled={dis} on={s.voicemail.result_codes.includes(c.code)} onClick={() => {
                const has = s.voicemail.result_codes.includes(c.code);
                const next = has ? s.voicemail.result_codes.filter((x) => x !== c.code) : [...s.voicemail.result_codes, c.code];
                if (next.length) setS({ ...s, voicemail: { ...s.voicemail, result_codes: next } });
              }}>{c.label}</Chip>)}
            </div>
          </div>
          <Field label="名乗り（{担当者}）" htmlFor="vm-name" hint="「架電した人の名前」なら、千葉さんがかけたときは「千葉です」になります（西島さん以外が西島と名乗らない）">
            <Select id="vm-name" disabled={dis} value={s.voicemail.use_caller_name ? "caller" : "fixed"} onChange={(e) => setS({ ...s, voicemail: { ...s.voicemail, use_caller_name: e.target.value === "caller" } })}>
              <option value="caller">架電した人の名前</option><option value="fixed">決まった名前（別の人がかけたら「〇〇（西島の代理）」）</option>
            </Select>
          </Field>
          <Field label="決まった名前" htmlFor="vm-fixed"><Input id="vm-fixed" disabled={dis} maxLength={20} value={s.voicemail.sender_name} onChange={(e) => setS({ ...s, voicemail: { ...s.voicemail, sender_name: e.target.value } })} /></Field>
          <Field label="送る時間帯" htmlFor="vm-h1">
            <div className="flex items-center gap-1.5 text-xs">
              <Num id="vm-h1" value={s.voicemail.start_hour} min={0} max={23} disabled={dis} className="w-14" onChange={(v) => setS({ ...s, voicemail: { ...s.voicemail, start_hour: v ?? 9 } })} />時〜
              <Num id="vm-h2" value={s.voicemail.end_hour} min={1} max={24} disabled={dis} className="w-14" suffix="時" onChange={(v) => setS({ ...s, voicemail: { ...s.voicemail, end_hour: v ?? 20 } })} />
            </div>
          </Field>
          <div>
            <p className="mb-1 text-xs font-medium text-slate-600">文面（複数選ぶとABテスト）</p>
            <ul className="space-y-1">
              {vmTpls.map((x) => (
                <li key={x.id} className="flex items-center gap-2 text-sm"><span className="flex-1 truncate">{x.label}</span>
                  <Num id={`vw-${x.id}`} value={weightOf(s.voicemail.templates, x.id)} min={0} max={100} disabled={dis} suffix="%" className="w-16" onChange={(v) => setS({ ...s, voicemail: { ...s.voicemail, templates: setWeight(s.voicemail.templates, x.id, v) } })} />
                </li>
              ))}
            </ul>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>架電の優先ランク</CardTitle><span className="text-xs text-slate-500">S→A→B→C の順に並びます。どれにも当たらない人は C（通常架電・全員架電対象）</span></CardHeader>
        <CardContent className="space-y-3">
          <ul className="grid gap-x-6 gap-y-1.5 md:grid-cols-2">
            {SIGNALS.map((sig) => (
              <li key={sig} className="flex items-center justify-between gap-2 text-sm">
                <span>{SIGNAL_LABEL[sig]}</span>
                <div className="flex gap-0.5" role="group" aria-label={`${SIGNAL_LABEL[sig]}のランク`}>
                  {(["S", "A", "B", "C"] as const).map((r) => <Chip key={r} disabled={dis} on={rankOf(sig) === r} onClick={() => setRank(sig, r)}>{r}</Chip>)}
                </div>
              </li>
            ))}
          </ul>
          <Field label="「複数回アクセス」とみなす回数" htmlFor="rk-mv"><Num id="rk-mv" value={s.rank_rules.multi_visit} min={2} max={20} disabled={dis} suffix="回以上" onChange={(v) => setS({ ...s, rank_rules: { ...s.rank_rules, multi_visit: v ?? 2 } })} /></Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>送りすぎ・かけすぎ防止</CardTitle></CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-3">
          <Field label="1人に送るSMSの上限（30日・スカウト＋留守電＋個別の合計）" htmlFor="lim-sms"><Num id="lim-sms" value={s.max_sms_per_contact} min={1} max={50} disabled={dis} suffix="通" onChange={(v) => setS({ ...s, max_sms_per_contact: v ?? 5 })} /></Field>
          <Field label="本日の架電で1人にかける上限" htmlFor="lim-call"><Num id="lim-call" value={s.max_calls_per_contact} min={1} max={30} disabled={dis} suffix="回" onChange={(v) => setS({ ...s, max_calls_per_contact: v ?? 6 })} /></Field>
          <Field label="同じ人に続けてかけるまで空ける時間" htmlFor="lim-gap"><Num id="lim-gap" value={s.recall_min_hours} min={0} max={168} disabled={dis} suffix="時間" onChange={(v) => setS({ ...s, recall_min_hours: v ?? 3 })} /></Field>
        </CardContent>
      </Card>

      {canEdit ? (
        <div className="sticky bottom-0 z-10 -mx-1 flex items-center justify-end gap-3 border-t border-border bg-white/95 px-1 py-3 backdrop-blur">
          <span className="text-xs text-slate-500">保存すると次の配信から反映されます（変更は操作ログに残ります）</span>
          <Button type="submit" disabled={pending} data-testid="scout-save"><Save />設定を保存</Button>
        </div>
      ) : null}
    </form>
  );
}
