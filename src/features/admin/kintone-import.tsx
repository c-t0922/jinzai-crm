"use client";
import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Ban, CloudDownload, Loader2, PlugZap, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Select, Textarea } from "@/components/ui/input";
import { guessMapping, TARGET_FIELDS, type TargetField } from "@/lib/import/normalize";
import {
  kintoneConsentValues, kintoneImportFinish, kintoneImportStart, kintoneImportStep, kintoneInspect, kintonePreview,
  type KintoneInfo, type KintonePreview,
} from "@/server/domain/import/kintone-actions";
import type { ImportBatchResult } from "@/server/domain/import/actions";
import { fmtNum } from "@/lib/format";
import { toCsv } from "@/lib/csv";

const PAUSE_MS = 300; // kintone への読み取りの間隔（1 回ずつ順番に）
const MAX_RETRY = 3;
const STORE_KEY = "kintone-import-mapping"; // フィールドコードのみ保存（個人情報は保存しない）

type KMap = Partial<Record<TargetField, string>>;
type Totals = ImportBatchResult & { processed: number; lastId: number };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function KintoneImport() {
  const router = useRouter();
  const [info, setInfo] = useState<KintoneInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [map, setMap] = useState<KMap>({});
  const [consentCode, setConsentCode] = useState("");
  const [consentOptions, setConsentOptions] = useState<string[]>([]);
  const [consentValues, setConsentValues] = useState<Record<string, "granted" | "denied" | "">>({});
  const [basis, setBasis] = useState("");
  const [preview, setPreview] = useState<KintonePreview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [running, setRunning] = useState(false);
  const [totals, setTotals] = useState<Totals | null>(null);
  const [goal, setGoal] = useState(0);
  const [failures, setFailures] = useState<{ recordId: string; reason: string }[]>([]);
  const cancelRef = useRef(false);

  async function connect() {
    setLoading(true);
    setError(null);
    const r = await kintoneInspect();
    setLoading(false);
    if (!r.ok) return void setError(r.error);
    setInfo(r.data);
    let saved: KMap | null = null;
    try {
      saved = JSON.parse(localStorage.getItem(`${STORE_KEY}:${r.data.appId}`) ?? "null") as KMap | null;
    } catch { /* 保存なし */ }
    const codes = new Set(r.data.fields.map((f) => f.code));
    // 推測した対応付けに、保存済みの対応付けを上書きする（後から追加した項目＝年収なども自動で埋まる）
    const g = guessMapping(r.data.fields.map((f) => f.label));
    const m: KMap = {};
    for (const [k, i] of Object.entries(g) as [TargetField, number][]) m[k] = r.data.fields[i].code;
    if (!m.recordId) m.recordId = r.data.fields.find((f) => f.type === "RECORD_NUMBER")?.code ?? "$id";
    if (saved && Object.values(saved).every((c) => !c || codes.has(c))) Object.assign(m, saved);
    setMap(m);
  }

  /** 対応付けの変更：試し変換と確認をやり直し、フィールドコードだけをこのブラウザに保存 */
  function changeMap(next: KMap) {
    setMap(next);
    setPreview(null);
    setConfirmed(false);
    if (info) try { localStorage.setItem(`${STORE_KEY}:${info.appId}`, JSON.stringify(next)); } catch { /* 保存できなくても動作する */ }
  }

  async function chooseConsent(code: string) {
    setConsentCode(code);
    setConsentValues({});
    setConsentOptions([]);
    setPreview(null);
    if (!code) return;
    const r = await kintoneConsentValues(code);
    if (!r.ok) return void toast.error(r.error);
    setConsentOptions(r.data);
  }

  const consent = useMemo(() => {
    if (!consentCode) return null;
    const g = Object.entries(consentValues).filter(([, v]) => v === "granted").map(([k]) => k);
    const d = Object.entries(consentValues).filter(([, v]) => v === "denied").map(([k]) => k);
    return g.length || d.length ? { code: consentCode, granted: g, denied: d } : null;
  }, [consentCode, consentValues]);
  const needsBasis = consent !== null;

  async function runPreview() {
    setPreviewing(true);
    const r = await kintonePreview({ mapping: map, consent });
    setPreviewing(false);
    if (!r.ok) return void toast.error(r.error);
    setPreview(r.data);
  }

  const nameMapped = !!(map.fullName || map.lastName);
  const resumable = info?.lastJob && info.lastJob.status !== "completed" && (info.lastJob.resumeAfter ?? 0) > 0 ? info.lastJob : null;
  const ready = !!info && !!preview && preview.ok > 0 && !!map.recordId && nameMapped && (!needsBasis || basis.trim().length >= 5) && confirmed && !running;

  async function run(afterId: number) {
    if (!info) return;
    cancelRef.current = false;
    setRunning(true);
    setFailures([]);
    const s = await kintoneImportStart({ afterId, consentBasis: needsBasis ? basis.trim() : null });
    if (!s.ok) {
      setRunning(false);
      return void toast.error(s.error);
    }
    const { jobId, total } = s.data;
    setGoal(total);
    const t: Totals = { processed: 0, inserted: 0, updated: 0, granted: 0, denied: 0, duplicates: 0, errors: 0, lastId: afterId };
    setTotals({ ...t });
    const fails: { recordId: string; reason: string }[] = [];
    let limit = 500;
    let status: "completed" | "canceled" | "failed" = "completed";
    for (;;) {
      if (cancelRef.current) {
        status = "canceled";
        break;
      }
      let res = await kintoneImportStep({ jobId, afterId: t.lastId, limit, mapping: map, consent });
      // 一時的な失敗：少し待って件数を減らして再試行（同じ範囲の再反映は冪等で二重登録しない）
      for (let k = 0; !res.ok && k < MAX_RETRY && !cancelRef.current; k++) {
        await sleep(3000 * (k + 1));
        limit = Math.max(100, Math.floor(limit / 2));
        res = await kintoneImportStep({ jobId, afterId: t.lastId, limit, mapping: map, consent });
      }
      if (!res.ok) {
        status = "failed";
        toast.error(`${res.error}（${fmtNum(t.processed)} 件まで反映済み。「続きから再開」で再開できます）`, { duration: 15000 });
        break;
      }
      for (const k of Object.keys(res.data.result) as (keyof ImportBatchResult)[]) t[k] += res.data.result[k];
      t.processed += res.data.fetched;
      if (res.data.lastId !== null) t.lastId = res.data.lastId;
      fails.push(...res.data.failures);
      setTotals({ ...t });
      if (res.data.done) break;
      await sleep(PAUSE_MS);
    }
    await kintoneImportFinish(jobId, status);
    setFailures(fails);
    setRunning(false);
    if (status === "completed") toast.success("kintone からの取り込みが完了しました");
    if (status === "canceled") toast("取り込みを中止しました（反映済みの分はそのまま残ります。「続きから再開」できます）");
    const again = await kintoneInspect();
    if (again.ok) setInfo(again.data);
    router.refresh();
  }

  function downloadFailures() {
    const blob = new Blob(["﻿" + toCsv(["レコード番号", "理由"], failures.map((f) => [f.recordId, f.reason]))], { type: "text/csv" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "kintone取り込みエラー.csv";
    a.click();
    URL.revokeObjectURL(a.href);
  }

  if (!info) {
    return (
      <div className="space-y-3">
        <p className="flex items-start gap-2 rounded-md bg-slate-50 p-3 text-xs text-slate-700">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-accent-blue" aria-hidden />
          <span>kintone のデータは<strong>読み取りだけ</strong>行います（追加・変更・削除はしません）。500 件ずつ 1 回ずつ順番に読み取るため、kintone 側の動作に影響しません。</span>
        </p>
        <Button variant="accent" onClick={connect} disabled={loading} data-testid="kintone-connect">
          {loading ? <Loader2 className="animate-spin" aria-hidden /> : <PlugZap aria-hidden />}
          kintone に接続して確認
        </Button>
        {error ? <p className="text-sm text-rose-600" role="alert">{error}</p> : null}
      </div>
    );
  }

  const fieldSelect = (field: TargetField) => (
    <Select id={`kmap-${field}`} value={map[field] ?? ""} disabled={running}
      onChange={(e) => {
        const n = { ...map };
        if (e.target.value === "") delete n[field];
        else n[field] = e.target.value;
        changeMap(n);
      }}>
      <option value="">（使わない）</option>
      {info.fields.map((f) => <option key={f.code} value={f.code}>{f.label}{f.label !== f.code ? `（${f.code}）` : ""}</option>)}
    </Select>
  );
  const requests = Math.ceil(info.total / 500) + 2;

  return (
    <div className="space-y-6">
      <section className="space-y-2" data-testid="kintone-info">
        <h2 className="text-sm font-semibold">1. 接続の確認</h2>
        <p className="text-sm">
          {info.mode === "mock" ? <span className="mr-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-900">架空データ（開発用）</span> : null}
          アプリ {info.appId}：<span className="tabular font-semibold">{fmtNum(info.total)}</span> 件
          <span className="ml-2 text-xs text-slate-500">読み取り回数の見込み 約 {fmtNum(requests)} 回（kintone の上限は 1 アプリ 1 日 10,000 回）</span>
        </p>
        {info.blocked.length ? (
          <p className="flex items-start gap-2 rounded-md bg-amber-50 p-3 text-xs text-amber-900">
            <Ban className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>次のフィールドは信用情報・住宅ローン審査・資産等に関わるため、kintone から読み取りもしません：{info.blocked.join("、")}</span>
          </p>
        ) : null}
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold">2. 項目の対応付け</h2>
        <p className="text-xs text-slate-600">同じアプリをもう一度取り込むと、レコード番号で照合して更新します（二重登録しません）。CSV で取り込み済みの顧客も、同じアプリ番号・レコード番号なら更新になります。</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {(Object.keys(TARGET_FIELDS) as TargetField[]).filter((f) => f !== "consent").map((f) => (
            <Field key={f} label={`${TARGET_FIELDS[f].label}${f === "recordId" ? "（必須）" : ""}`} htmlFor={`kmap-${f}`}>{fieldSelect(f)}</Field>
          ))}
        </div>
        {!nameMapped ? <p className="text-xs text-rose-600" role="alert">「氏名」または「姓」を対応付けてください。</p> : null}
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold">3. 人材事業の利用許諾（任意）</h2>
        <p className="text-xs text-slate-600">対応付けない場合、全員「未確認」で登録され架電できません。許諾は後から「個人情報・利用許諾管理」でも登録できます。</p>
        <Field label="利用許諾のフィールド" htmlFor="kconsent" className="max-w-xs">
          <Select id="kconsent" value={consentCode} disabled={running} onChange={(e) => chooseConsent(e.target.value)}>
            <option value="">（使わない）</option>
            {info.fields.filter((f) => f.code !== "$id").map((f) => <option key={f.code} value={f.code}>{f.label}</option>)}
          </Select>
        </Field>
        {consentCode ? (
          <div className="space-y-3">
            {!consentOptions.length ? <p className="text-xs text-slate-500">値が見つかりません（先頭 500 件がすべて空欄）。</p> : (
              <table className="text-sm">
                <thead><tr className="text-left text-xs text-slate-500"><th className="py-1 pr-6 font-medium">値</th><th className="font-medium">扱い</th></tr></thead>
                <tbody>
                  {consentOptions.map((v) => (
                    <tr key={v}>
                      <td className="py-1 pr-6">{v}</td>
                      <td>
                        <Select aria-label={`${v} の扱い`} value={consentValues[v] ?? ""} disabled={running} className="h-8 w-40"
                          onChange={(e) => { setConsentValues((m) => ({ ...m, [v]: e.target.value as "granted" | "denied" | "" })); setPreview(null); }}>
                          <option value="">未確認（架電不可）</option>
                          <option value="granted">許諾あり</option>
                          <option value="denied">許諾なし</option>
                        </Select>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {needsBasis ? (
              <Field label="許諾の根拠（必須・監査ログと各顧客の許諾履歴に残ります）" htmlFor="kbasis" className="max-w-xl">
                <Textarea id="kbasis" rows={2} value={basis} onChange={(e) => setBasis(e.target.value)} maxLength={300} disabled={running}
                  placeholder="例：2024年4月以降の問合せフォームで「キャリア相談の案内を受け取る」に同意（規約 v3）" />
              </Field>
            ) : null}
          </div>
        ) : null}
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold">4. 試しに変換（先頭 500 件・まだ保存しません）</h2>
        <Button variant="outline" onClick={runPreview} disabled={previewing || running || !map.recordId || !nameMapped} data-testid="kintone-preview">
          {previewing ? <Loader2 className="animate-spin" aria-hidden /> : null}試しに変換する
        </Button>
        {preview ? (
          <>
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3 lg:grid-cols-6" data-testid="kintone-check">
              {[["取り込み可能", preview.ok], ["取り込めない", preview.bad], ["電話番号なし", preview.noPhone], ["許諾あり", preview.granted], ["許諾なし", preview.denied], ["未確認（架電不可）", preview.ok - preview.granted - preview.denied]].map(([l, v]) => (
                <div key={l as string} className="rounded-md border border-border p-3"><dt className="text-xs text-slate-500">{l}</dt><dd className="tabular text-lg font-semibold">{fmtNum(v as number)}</dd></div>
              ))}
            </dl>
            <p className="text-xs text-slate-500">先頭 {fmtNum(preview.checked)} 件での結果です。</p>
            {preview.reasons.length ? <ul className="text-xs text-slate-600">{preview.reasons.map(([r, n]) => <li key={r}>{r}：{fmtNum(n)} 件</li>)}</ul> : null}
            {preview.sample.length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <caption className="mb-1 text-left text-slate-500">変換結果の例（電話は一部伏せ字）</caption>
                  <thead><tr className="text-left text-slate-500"><th className="py-1 pr-3">レコード番号</th><th className="pr-3">氏名</th><th className="pr-3">カナ</th><th className="pr-3">電話</th><th className="pr-3">都道府県</th><th className="pr-3">問合せ日</th><th>許諾</th></tr></thead>
                  <tbody>
                    {preview.sample.map((r) => (
                      <tr key={r.recordId} className="border-t border-border">
                        <td className="py-1 pr-3">{r.recordId}</td>
                        <td className="pr-3">{r.lastName} {r.firstName}</td>
                        <td className="pr-3">{[r.lastKana, r.firstKana].filter(Boolean).join(" ") || "—"}</td>
                        <td className="tabular pr-3">{r.phones.join(" / ") || "—"}</td>
                        <td className="pr-3">{r.pref ?? "—"}</td>
                        <td className="pr-3">{r.inquiredAt ? r.inquiredAt.slice(0, 10) : "—"}</td>
                        <td>{r.consent === "granted" ? "許諾あり" : r.consent === "denied" ? "許諾なし" : "未確認"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </>
        ) : null}
      </section>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold">5. 取り込み</h2>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} disabled={running || !preview} />
          <span>このアプリのデータは人材事業での利用目的に沿って取り込めるものであり、信用情報（CIC・JICC 等）・住宅ローン審査・資産情報のフィールドを対応付けていないことを確認しました（年収・借入額は本人申告を帯でのみ保存）。</span>
        </label>
        <p className="text-xs text-slate-500">取り込み中はこの画面を開いたままにしてください（25 万件で 20〜40 分ほど）。閉じたり止まったりしても「続きから再開」できます。</p>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="accent" onClick={() => run(0)} disabled={!ready} data-testid="kintone-run">
            {running ? <Loader2 className="animate-spin" aria-hidden /> : <CloudDownload aria-hidden />}
            {fmtNum(info.total)} 件を取り込む
          </Button>
          {resumable ? (
            <Button variant="outline" onClick={() => run(resumable.resumeAfter ?? 0)} disabled={!ready} data-testid="kintone-resume">
              続きから再開（レコードID {fmtNum(resumable.resumeAfter)} より後）
            </Button>
          ) : null}
          {running ? <Button variant="outline" onClick={() => { cancelRef.current = true; }}>中止</Button> : null}
        </div>
      </section>

      {totals ? (
        <section className="space-y-2" aria-live="polite" data-testid="kintone-result">
          <h2 className="text-sm font-semibold">{running ? "取り込み中…" : "取り込み結果"}</h2>
          <div className="h-2 w-full overflow-hidden rounded bg-slate-100" role="progressbar" aria-valuemin={0} aria-valuemax={goal} aria-valuenow={totals.processed}>
            <div className="h-full bg-accent-blue transition-all" style={{ width: `${goal ? Math.min(100, (totals.processed / goal) * 100) : 0}%` }} />
          </div>
          <p className="tabular text-sm">
            {fmtNum(totals.processed)} / {fmtNum(goal)} 件　新規 {fmtNum(totals.inserted)}・更新 {fmtNum(totals.updated)}・エラー {fmtNum(totals.errors)}・
            許諾反映 {fmtNum(totals.granted)}・拒否反映 {fmtNum(totals.denied)}・重複候補 {fmtNum(totals.duplicates)}
          </p>
          {!running && failures.length ? <Button size="sm" variant="outline" onClick={downloadFailures}>取り込めなかったレコード（{fmtNum(failures.length)} 件）を CSV で保存</Button> : null}
        </section>
      ) : null}
    </div>
  );
}
