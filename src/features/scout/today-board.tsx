"use client";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, ArrowDownUp, CircleSlash, FlaskConical, MessageCircle, MousePointerClick, PauseCircle, PhoneCall, RefreshCw, Search, Send, Voicemail } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { EmptyState, ErrorState } from "@/components/states";
import { createSupabaseBrowser } from "@/lib/supabase/client";
import { fmtDateTime, fmtNum, fmtPct, ratio } from "@/lib/format";
import { EMPLOYMENT_TYPES, INCOME_BANDS } from "@/lib/import/normalize";
import { EXCLUDE_LABEL, RANK_META, REGIONS, RUN_ISSUE_LABEL, SCOUT_VIEWS, SEND_ERROR_LABEL, SIGNAL_LABEL, regionOf, type Rank, type ScoutView, type Signal } from "@/lib/scout";
import { cn } from "@/lib/utils";
import { reviewScoutReply } from "@/server/domain/scout/actions";

export type ScoutItem = {
  id: string; contactId: string; listDate: string; rank: Rank; signals: Signal[]; name: string; phone: string | null; age: number | null;
  area: string | null; employment: string | null; incomeBand: string | null; sentAt: string | null; openCount: number;
  firstOpenedAt: string | null; lastOpenedAt: string | null; reply: string | null; interest: string | null; review: boolean;
  callState: "untouched" | "recall" | "done" | "excluded"; callCount: number; lastResult: string | null; lastCalledAt: string | null;
  nextCallAt: string | null; preferredAt: string | null; handler: string | null; lockedByOther: boolean; memo: string | null;
  pattern: string | null; excludedReason: string | null; test: boolean; voicemailSms: string | null;
};
export type ScoutErrorRow = { id: string; contactId: string; name: string; phone: string | null; status: string; error: string | null; attempts: number; at: string };
export type ScoutKpi = {
  planned: number; dailyCount: number; sent: number; failed: number; queued: number; skipped: number; lpVisitors: number; replied: number;
  targets: number; called: number; notCalled: number; connected: number; voicemail: number; voicemailSms: number; appointments: number; testMode: boolean;
};
export type ScoutRun = { id: string; run_date: string; status: string; planned: number; carried_in: number; test_mode: boolean; last_issue: string | null; started_at: string | null; finished_at: string | null };
export type ScoutToday = {
  date: string; run: ScoutRun | null; items: (ScoutItem | ScoutErrorRow)[]; kpi: ScoutKpi; counts: Record<string, number>;
  settings: { enabled: boolean; paused: boolean; emergencyStop: boolean; start: string; end: string; callWindow: { start: string; end: string }; weekdays: number[] };
};

const REFRESH_SEC = 15;
const CALL_STATE: Record<ScoutItem["callState"], { label: string; tone: "slate" | "amber" | "emerald" | "rose" }> = {
  untouched: { label: "未架電", tone: "slate" },
  recall: { label: "再架電", tone: "amber" },
  done: { label: "対応完了", tone: "emerald" },
  excluded: { label: "対象外", tone: "rose" },
};
const RESULT_LABEL: Record<string, string> = {
  no_answer: "不在", voicemail: "留守電", busy: "話し中", other_person: "本人以外", connected: "接続", intent_yes: "転職意向あり",
  intent_future: "将来検討", callback: "再架電希望", appointment: "アポ獲得", intent_no: "意向なし", invalid_number: "不通", out_of_scope: "対象外",
  complaint: "クレーム", refused: "架電拒否", interview_wanted: "面談希望", diagnosis_wanted: "診断希望", in_progress: "対応中",
  not_interested: "興味なし", sms_stop: "配信停止", other: "その他", consent_unknown: "許諾未確認",
};
/** 返信の自動分類を人が確認・修正する（P1-SCOUT-07）。「要確認」の人は確認するまで自動の SMS を止めている */
function ReplyFix({ contactId, interest, review, onDone }: { contactId: string; interest: string | null; review: boolean; onDone: () => void }) {
  const [pending, start] = useTransition();
  return (
    <label className="mt-1 flex items-center gap-1">
      <span className={cn("shrink-0 text-[10px]", review ? "font-semibold text-amber-700" : "text-slate-400")}>{review ? "確認して選ぶ" : "分類"}</span>
      <select aria-label="返信の分類を直す" disabled={pending} value="" data-testid="reply-fix"
        className="h-6 w-full min-w-0 rounded border border-border bg-white px-1 text-[11px] text-slate-700"
        onChange={(e) => {
          const v = e.target.value;
          if (!v) return;
          start(async () => {
            const res = await reviewScoutReply(contactId, v as "interview_wanted" | "diagnosis_wanted" | "callback" | "not_interested" | "none");
            if (!res.ok) return void toast.error(res.error);
            toast.success("返信の分類を変更しました");
            onDone();
          });
        }}>
        <option value="">{interest ? `${INTEREST_LABEL[interest] ?? interest}（変更）` : "選ぶ"}</option>
        <option value="interview_wanted">①面談希望</option>
        <option value="diagnosis_wanted">②診断希望</option>
        <option value="callback">折り返し希望</option>
        <option value="not_interested">③興味なし（対象外にする）</option>
        <option value="none">特になし（通常どおり）</option>
      </select>
    </label>
  );
}

const INTEREST_LABEL: Record<string, string> = { interview_wanted: "①面談希望", diagnosis_wanted: "②診断希望", callback: "折り返し希望", not_interested: "③興味なし", review: "要確認" };

type SortKey = "priority" | "lastAccess" | "sentAt" | "area" | "handler";
const SORTS: { key: SortKey; label: string }[] = [
  { key: "priority", label: "優先順位" }, { key: "lastAccess", label: "最終アクセスが新しい順" },
  { key: "sentAt", label: "SMS送信が早い順" }, { key: "area", label: "エリア順" }, { key: "handler", label: "担当者順" },
];

const hm = (iso: string | null) => (iso ? new Date(iso).toLocaleTimeString("ja-JP", { timeZone: "Asia/Tokyo", hour: "2-digit", minute: "2-digit" }) : null);
const isItem = (r: ScoutItem | ScoutErrorRow): r is ScoutItem => "rank" in r;
const nowMinutes = () => {
  const t = new Date().toLocaleTimeString("en-GB", { timeZone: "Asia/Tokyo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};
const toMin = (v: string) => { const [h, m] = v.split(":").map(Number); return h * 60 + m; };

function RankBadge({ rank, signals }: { rank: Rank; signals: Signal[] }) {
  const m = RANK_META[rank];
  const why = signals.length ? signals.map((s) => SIGNAL_LABEL[s]).join("・") : m.hint;
  return (
    <span title={why} aria-label={`ランク${m.label}：${why}`}
      className={cn("inline-grid size-7 place-items-center rounded-md text-sm font-bold tabular-nums", m.tone)}>{m.label}</span>
  );
}

function Missing() {
  return <span className="text-slate-400">未登録</span>;
}

/** 配信の状況（自動配信の進み具合と、止まっている理由） */
export function DeliveryStatus({ data, canManage }: { data: ScoutToday; canManage: boolean }) {
  const { kpi, run, settings } = data;
  const total = Math.max(kpi.planned, kpi.sent + kpi.failed + kpi.queued);
  const pct = total ? Math.round((kpi.sent / total) * 100) : 0;
  const m = nowMinutes();
  const sendingNow = settings.enabled && !settings.paused && !settings.emergencyStop && m >= toMin(settings.start) && m < toMin(settings.end);
  const inCallWindow = m >= toMin(settings.callWindow.start) && m < toMin(settings.callWindow.end);
  let state: { text: string; tone: string; icon: React.ReactNode };
  if (settings.emergencyStop) state = { text: "緊急停止中（自動配信・留守電SMSを止めています）", tone: "bg-rose-50 text-rose-800 ring-rose-200", icon: <CircleSlash className="size-4" /> };
  else if (!settings.enabled) state = { text: "自動配信はオフです", tone: "bg-slate-50 text-slate-700 ring-slate-200", icon: <PauseCircle className="size-4" /> };
  else if (settings.paused) state = { text: "一時停止中", tone: "bg-amber-50 text-amber-800 ring-amber-200", icon: <PauseCircle className="size-4" /> };
  else if (!run) state = { text: m < toMin(settings.start) ? `${settings.start} から自動で配信します` : "今日の配信はありません", tone: "bg-slate-50 text-slate-700 ring-slate-200", icon: <Send className="size-4" /> };
  else if (run.status === "sending" && kpi.queued === 0 && kpi.sent > 0) state = { text: `送信済み（${fmtNum(kpi.sent)}件）`, tone: "bg-emerald-50 text-emerald-800 ring-emerald-200", icon: <Send className="size-4" /> };
  else if (run.status === "sending" && m >= toMin(settings.end)) state = { text: "配信時間を過ぎました（未送信は締めて次回に回します）", tone: "bg-amber-50 text-amber-800 ring-amber-200", icon: <AlertTriangle className="size-4" /> };
  else if (run.status === "sending") state = { text: sendingNow ? `配信中（${settings.end} までに送り終える速さ）` : `${settings.start} から配信します（対象者は確定済み）`, tone: "bg-blue-50 text-blue-800 ring-blue-200", icon: <Send className="size-4" /> };
  else if (run.status === "done") state = { text: `配信完了${run.finished_at ? `（${hm(run.finished_at)}）` : ""}`, tone: "bg-emerald-50 text-emerald-800 ring-emerald-200", icon: <Send className="size-4" /> };
  else if (run.status === "incomplete") state = { text: "時間内に送りきれませんでした（未送信は次回に回します）", tone: "bg-amber-50 text-amber-800 ring-amber-200", icon: <AlertTriangle className="size-4" /> };
  else state = { text: "今日は配信しない日です", tone: "bg-slate-50 text-slate-700 ring-slate-200", icon: <PauseCircle className="size-4" /> };
  const issue = run?.last_issue && run.status === "sending" ? RUN_ISSUE_LABEL[run.last_issue] : null;

  return (
    <div className="rounded-xl border border-border bg-white p-3 shadow-card" data-testid="scout-delivery">
      <div className="flex flex-wrap items-center gap-2">
        <span className={cn("inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-sm font-medium ring-1 ring-inset", state.tone)}>{state.icon}{state.text}</span>
        {kpi.testMode ? <Badge tone="violet" className="text-xs"><FlaskConical className="size-3" />テストモード：実際には送っていません</Badge> : null}
        <span className="text-xs text-slate-500">配信 {settings.start}〜{settings.end}</span>
        <span className={cn("rounded px-1.5 py-0.5 text-xs", inCallWindow ? "bg-primary text-white" : "text-slate-500")}>
          メイン架電 {settings.callWindow.start}〜{settings.callWindow.end}{inCallWindow ? "（今）" : ""}
        </span>
        {canManage ? <Link href="/sms" className="ml-auto text-xs text-accent-blue hover:underline">SMS管理・設定へ</Link> : null}
      </div>
      <div className="mt-2.5 flex items-center gap-3">
        <div className="h-2 flex-1 overflow-hidden rounded-full bg-slate-100" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="SMSの送信の進み具合">
          <div className={cn("h-full rounded-full transition-[width] duration-700", kpi.testMode ? "bg-violet-500" : "bg-accent-blue")} style={{ width: `${pct}%` }} />
        </div>
        <span className="tabular shrink-0 text-sm"><b>{fmtNum(kpi.sent)}</b><span className="text-slate-500"> / {fmtNum(total || kpi.dailyCount)}件 送信{kpi.testMode ? "（テスト）" : ""}</span></span>
      </div>
      {issue ? <p className="mt-2 flex items-center gap-1.5 text-xs text-amber-800"><AlertTriangle className="size-3.5" />{issue}</p> : null}
      {run && run.carried_in > 0 ? <p className="mt-1 text-xs text-slate-500">前回送りきれなかった {run.carried_in} 人を先に送っています</p> : null}
    </div>
  );
}

function Kpi({ label, value, sub, tone, href, title }: { label: string; value: string; sub?: string; tone?: string; href?: string; title?: string }) {
  const body = (
    <>
      <div className="text-[11px] text-slate-500">{label}</div>
      <div className={cn("tabular mt-0.5 text-lg font-semibold leading-6", tone)}>{value}</div>
      {sub ? <div className="text-[11px] text-slate-400">{sub}</div> : null}
    </>
  );
  const cls = "block rounded-lg border border-border bg-white px-3 py-2 shadow-card";
  return href ? <Link href={href} className={cn(cls, "hover:border-accent-blue/50")} title={title}>{body}</Link> : <div className={cls} title={title}>{body}</div>;
}

/**
 * 本日の架電（P1-SCOUT-05/06、指示書 7・11 章）。朝に SMS を送れた人が送信と同時に並ぶ。
 * LP のアクセスや返信は 15 秒ごとにブラウザ→DB で取り直し、優先ランクの上がった人を知らせる（自動で発信はしない）。
 */
export function TodayBoard({ initial, view, canManage }: { initial: ScoutToday; view: ScoutView; canManage: boolean }) {
  const router = useRouter();
  const [data, setData] = useState(initial);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [q, setQ] = useState("");
  const [rank, setRank] = useState<Rank | "all">("all");
  const [region, setRegion] = useState("all");
  const [sort, setSort] = useState<SortKey>("priority");
  const [flash, setFlash] = useState<Set<string>>(new Set());
  const [prevInit] = useState(() => new Map(initial.items.filter(isItem).map((r) => [r.id, { rank: r.rank, open: r.openCount, reply: r.reply }])));
  const prev = useRef<Map<string, { rank: Rank; open: number; reply: string | null }>>(prevInit);
  const [now, setNow] = useState(() => Date.now());
  const busy = useRef(false);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- サーバーから届いた一覧（表示の切り替え）との同期
  useEffect(() => { setData(initial); }, [initial]);

  // 前回から変わった人（LP アクセス・返信・ランク上昇）を色付けして知らせる（自動更新で新しい一覧が届いたとき）
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const noticeChanges = useCallback((data: ScoutToday) => {
    const rows = data.items.filter(isItem);
    const changed: string[] = [];
    const msgs: string[] = [];
    const order = { S: 0, A: 1, B: 2, C: 3, X: 4 } as const;
    for (const r of rows) {
      const p = prev.current.get(r.id);
      if (p) {
        if (r.openCount > p.open) { changed.push(r.id); msgs.push(`${r.name}様がLPにアクセスしました`); }
        else if (r.reply && r.reply !== p.reply) { changed.push(r.id); msgs.push(`${r.name}様からSMSの返信がありました`); }
        else if (order[r.rank] < order[p.rank]) changed.push(r.id);
      }
      prev.current.set(r.id, { rank: r.rank, open: r.openCount, reply: r.reply });
    }
    if (changed.length) {
      setFlash((f) => new Set([...f, ...changed]));
      msgs.slice(0, 3).forEach((m) => toast.info(m));
      if (flashTimer.current) clearTimeout(flashTimer.current);
      flashTimer.current = setTimeout(() => setFlash(new Set()), 20_000);
    }
  }, []);
  useEffect(() => () => { if (flashTimer.current) clearTimeout(flashTimer.current); }, []);

  const reload = useCallback(async (manual = false) => {
    if (busy.current) return;
    busy.current = true;
    if (manual) setLoading(true);
    try {
      const { data: d, error: e } = await createSupabaseBrowser().rpc("scout_today", { p_view: view, p_date: null });
      if (e) { setError(true); return; }
      setError(false);
      noticeChanges(d as ScoutToday);
      setData(d as ScoutToday);
      setNow(Date.now());
    } catch {
      setError(true);
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }, [view, noticeChanges]);

  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === "visible") void reload(); }, REFRESH_SEC * 1000);
    const onVis = () => { if (document.visibilityState === "visible") void reload(); };
    document.addEventListener("visibilitychange", onVis);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", onVis); };
  }, [reload]);

  const rows = useMemo(() => {
    const items = data.items.filter(isItem);
    const k = q.trim();
    const filtered = items.filter((r) =>
      (rank === "all" || r.rank === rank) &&
      (region === "all" || regionOf(r.area?.split(" ")[0])?.key === region) &&
      (!k || r.name.includes(k) || (r.phone ?? "").includes(k)));
    if (sort === "priority") return filtered;
    const s = [...filtered];
    const t = (v: string | null) => (v ? new Date(v).getTime() : 0);
    if (sort === "lastAccess") s.sort((a, b) => t(b.lastOpenedAt) - t(a.lastOpenedAt));
    if (sort === "sentAt") s.sort((a, b) => (t(a.sentAt) || Infinity) - (t(b.sentAt) || Infinity));
    if (sort === "area") s.sort((a, b) => (a.area ?? "ん").localeCompare(b.area ?? "ん", "ja"));
    if (sort === "handler") s.sort((a, b) => (a.handler ?? "ん").localeCompare(b.handler ?? "ん", "ja"));
    return s;
  }, [data.items, q, rank, region, sort]);
  const errors = data.items.filter((r): r is ScoutErrorRow => !isItem(r));
  const k = data.kpi;
  const rankCounts = useMemo(() => {
    const c: Record<string, number> = { S: 0, A: 0, B: 0, C: 0 };
    for (const r of data.items.filter(isItem)) if (r.rank !== "X") c[r.rank]++;
    return c;
  }, [data.items]);
  const callable = view !== "done" && view !== "excluded" && view !== "errors";
  const startHref = `/call-center?scout=${view === "errors" || view === "done" || view === "excluded" ? "today" : view}`;

  return (
    <div className="space-y-3">
      <DeliveryStatus data={data} canManage={canManage} />

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6" data-testid="scout-kpis">
        <Kpi label="本日のSMS配信予定" value={`${fmtNum(k.planned || k.dailyCount)}件`} sub={k.planned ? "対象者確定済み" : "対象者は配信前に確定"} />
        <Kpi label={k.testMode ? "SMS送信完了（テスト）" : "SMS送信完了"} value={`${fmtNum(k.sent)}件`} tone={k.testMode ? "text-violet-700" : undefined} sub={k.queued ? `残り ${fmtNum(k.queued)}件` : undefined} />
        <Kpi label="SMS送信失敗" value={`${fmtNum(k.failed)}件`} tone={k.failed ? "text-rose-600" : undefined} href="/today?view=errors" sub={k.skipped ? `直前の確認で除外 ${k.skipped}件` : undefined} />
        <Kpi label="LPアクセス人数" value={`${fmtNum(k.lpVisitors)}人`} sub={`アクセス率 ${fmtPct(ratio(k.lpVisitors, k.sent))}`} title="分母：SMS送信完了。SMSの開封ではなく、専用ページの表示（自動アクセスは除く）" />
        <Kpi label="SMS返信人数" value={`${fmtNum(k.replied)}人`} sub={`返信率 ${fmtPct(ratio(k.replied, k.sent))}`} href="/messages" />
        <Kpi label="本日の架電対象" value={`${fmtNum(k.targets)}人`} sub="LPを見ていない人も含む" />
        <Kpi label="架電完了" value={`${fmtNum(k.called)}人`} />
        <Kpi label="未架電" value={`${fmtNum(k.notCalled)}人`} tone={k.notCalled ? "text-amber-700" : undefined} />
        <Kpi label="架電進捗率" value={fmtPct(ratio(k.called, k.targets))} title="分母：本日の架電対象" />
        <Kpi label="接続人数" value={`${fmtNum(k.connected)}人`} sub={`接続率 ${fmtPct(ratio(k.connected, k.called))}`} />
        <Kpi label="留守電" value={`${fmtNum(k.voicemail)}件`} sub={`留守電SMS ${fmtNum(k.voicemailSms)}件`} />
        <Kpi label="アポイント獲得" value={`${fmtNum(k.appointments)}件`} tone={k.appointments ? "text-emerald-700" : undefined} />
      </div>

      <div className="rounded-xl border border-border bg-white shadow-card">
        <nav className="flex gap-1 overflow-x-auto border-b border-border px-2 pt-2" aria-label="リストの種類">
          {SCOUT_VIEWS.map((v) => {
            const n = data.counts[v.key];
            const active = v.key === view;
            return (
              <Link key={v.key} href={v.key === "today" ? "/today" : `/today?view=${v.key}`} scroll={false}
                className={cn("-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-sm", active ? "border-primary font-semibold text-primary" : "border-transparent text-slate-600 hover:text-slate-900")}
                aria-current={active ? "page" : undefined}>
                {v.label}{typeof n === "number" ? <span className={cn("tabular rounded px-1 text-[11px]", active ? "bg-primary text-white" : "bg-slate-100 text-slate-600")}>{n}</span> : null}
              </Link>
            );
          })}
        </nav>

        {view !== "errors" ? (
          <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2">
            <div className="flex items-center gap-1" role="group" aria-label="ランクで絞る">
              {(["all", "S", "A", "B", "C"] as const).map((r) => (
                <button key={r} type="button" onClick={() => setRank(r)} aria-pressed={rank === r}
                  className={cn("h-8 rounded-md px-2.5 text-xs font-medium ring-1 ring-inset", rank === r ? "bg-primary text-white ring-primary" : "bg-white text-slate-700 ring-border hover:bg-slate-50")}>
                  {r === "all" ? "すべて" : `${r}（${rankCounts[r]}）`}
                </button>
              ))}
            </div>
            <Select aria-label="エリアで絞る" value={region} onChange={(e) => setRegion(e.target.value)} className="h-8 w-auto text-xs">
              <option value="all">全エリア</option>
              {REGIONS.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
            </Select>
            <div className="flex items-center gap-1">
              <ArrowDownUp className="size-3.5 text-slate-400" aria-hidden />
              <Select aria-label="並び替え" value={sort} onChange={(e) => setSort(e.target.value as SortKey)} className="h-8 w-auto text-xs">
                {SORTS.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
              </Select>
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2 top-2 size-4 text-slate-400" aria-hidden />
              <Input aria-label="名前・電話番号で探す" placeholder="名前・電話下4桁" value={q} onChange={(e) => setQ(e.target.value)} className="h-8 w-40 pl-7 text-xs" />
            </div>
            <div className="ml-auto flex items-center gap-2">
              <span className="text-[11px] text-slate-400">{REFRESH_SEC}秒ごとに自動更新</span>
              <Button size="sm" variant="ghost" onClick={() => void reload(true)} aria-label="今すぐ更新" disabled={loading}><RefreshCw className={cn(loading && "animate-spin")} /></Button>
              {callable ? (
                <Button size="sm" variant="accent" onClick={() => router.push(startHref)} data-testid="scout-start-calling">
                  <PhoneCall />優先順に架電する
                </Button>
              ) : null}
            </div>
          </div>
        ) : null}

        {error ? <ErrorState description="通信状態を確認してください。自動で再取得します。" action={<Button size="sm" variant="outline" onClick={() => void reload(true)}>再読み込み</Button>} /> : null}

        {view === "errors" ? (
          errors.length === 0 ? <EmptyState title="送信エラーはありません" /> : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-slate-50 text-left text-xs text-slate-500"><tr><th className="px-3 py-2">顧客名</th><th className="px-3 py-2">電話番号</th><th className="px-3 py-2">状況</th><th className="px-3 py-2">理由</th><th className="px-3 py-2">試行</th><th className="px-3 py-2">日時</th></tr></thead>
                <tbody>
                  {errors.map((r) => (
                    <tr key={r.id} className="border-t border-border">
                      <td className="px-3 py-2"><Link href={`/contacts/${r.contactId}`} className="font-medium hover:underline">{r.name}</Link></td>
                      <td className="tabular px-3 py-2 text-slate-600">{r.phone ?? <Missing />}</td>
                      <td className="px-3 py-2">{r.status === "failed" ? <Badge tone="rose">送信失敗</Badge> : <Badge tone="slate">送信前に除外</Badge>}</td>
                      <td className="px-3 py-2 text-xs">{SEND_ERROR_LABEL[r.error ?? ""] ?? r.error ?? "—"}</td>
                      <td className="tabular px-3 py-2">{r.attempts}</td>
                      <td className="tabular px-3 py-2 text-xs text-slate-500">{fmtDateTime(r.at)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : rows.length === 0 && !error ? (
          <EmptyState title={view === "today" ? (data.run ? "条件に合う人はいません" : "今日の架電リストはまだありません") : "該当する人はいません"}
            description={view === "today" && !data.run ? `朝 ${data.settings.start} からSMSを送った人が、送信と同時にここに並びます。` : undefined} />
        ) : (
          <>
            {/* PC：表 */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full min-w-[1080px] text-sm" data-testid="scout-table">
                <thead className="sticky top-0 z-10 bg-slate-50 text-left text-[11px] font-medium text-slate-500">
                  <tr>
                    <th className="w-10 px-2 py-2">優先</th><th className="px-2 py-2">顧客名・属性</th><th className="px-2 py-2">電話番号</th>
                    <th className="px-2 py-2">SMS送信</th><th className="px-2 py-2">LPアクセス</th><th className="px-2 py-2">SMS返信</th>
                    <th className="px-2 py-2">架電状況</th><th className="px-2 py-2">担当者</th><th className="px-2 py-2">対応メモ</th><th className="px-2 py-2 text-right">架電</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const st = CALL_STATE[r.callState];
                    const pref = r.preferredAt && new Date(r.preferredAt).getTime() <= now + 15 * 60_000;
                    return (
                      <tr key={r.id} data-testid="scout-row" data-rank={r.rank}
                        className={cn("border-t border-border align-top transition-colors", flash.has(r.id) && "bg-amber-50", r.lockedByOther && "opacity-60")}>
                        <td className="px-2 py-2"><RankBadge rank={r.rank} signals={r.signals} /></td>
                        <td className="max-w-[220px] px-2 py-2">
                          <Link href={`/contacts/${r.contactId}`} className="font-medium hover:underline">{r.name}</Link>
                          {r.listDate !== data.date ? <span className="ml-1 text-[10px] text-slate-400">{r.listDate.slice(5).replace("-", "/")}配信</span> : null}
                          <div className="mt-0.5 flex flex-wrap gap-x-2 text-[11px] text-slate-500">
                            <span>{r.age !== null ? `${r.age}歳` : <Missing />}</span>
                            <span>{r.area ?? <Missing />}</span>
                            <span>{r.employment ? (EMPLOYMENT_TYPES as Record<string, string>)[r.employment] ?? r.employment : <Missing />}</span>
                            <span>{r.incomeBand ? (INCOME_BANDS as Record<string, string>)[r.incomeBand] ?? r.incomeBand : "年収 未登録"}</span>
                          </div>
                        </td>
                        <td className="tabular whitespace-nowrap px-2 py-2 text-slate-700">{r.phone ?? <Missing />}</td>
                        <td className="whitespace-nowrap px-2 py-2 text-xs">
                          <span className="tabular">{hm(r.sentAt) ?? "—"}</span>
                          {r.test ? <Badge tone="violet" className="ml-1">テスト</Badge> : null}
                          {r.pattern ? <div className="text-[10px] text-slate-400">{r.pattern}</div> : null}
                        </td>
                        <td className="whitespace-nowrap px-2 py-2 text-xs">
                          {r.openCount > 0 ? (
                            <span className="inline-flex items-center gap-1 text-blue-700"><MousePointerClick className="size-3.5" />{r.openCount}回<span className="tabular text-slate-500">最終 {hm(r.lastOpenedAt)}</span></span>
                          ) : <span className="text-slate-400">アクセスなし</span>}
                          {r.signals.includes("form_submit") ? <div><Badge tone="emerald">予約済み</Badge></div> : null}
                        </td>
                        <td className="max-w-[180px] px-2 py-2 text-xs">
                          {r.interest ? <Badge tone={r.interest === "not_interested" ? "rose" : r.interest === "review" ? "amber" : "emerald"}>{INTEREST_LABEL[r.interest]}</Badge> : null}
                          {r.reply ? <p className="mt-0.5 line-clamp-2 text-slate-600" title={r.reply}><MessageCircle className="mr-0.5 inline size-3" />{r.reply}</p> : (r.interest ? null : <span className="text-slate-400">なし</span>)}
                          {r.interest || r.reply ? <ReplyFix contactId={r.contactId} interest={r.interest} review={r.review} onDone={() => void reload()} /> : null}
                        </td>
                        <td className="whitespace-nowrap px-2 py-2 text-xs">
                          <Badge tone={st.tone}>{st.label}</Badge>
                          {r.callCount > 0 ? <div className="mt-0.5 text-slate-500">{r.callCount}回・{RESULT_LABEL[r.lastResult ?? ""] ?? r.lastResult}</div> : null}
                          {r.voicemailSms === "sent" ? <div className="mt-0.5 inline-flex items-center gap-0.5 text-slate-500"><Voicemail className="size-3" />留守電SMS済</div> : null}
                          {r.callState === "excluded" && r.excludedReason ? <div className="mt-0.5 text-rose-600">{EXCLUDE_LABEL[r.excludedReason] ?? r.excludedReason}</div> : null}
                          {r.preferredAt ? <div className={cn("mt-0.5 tabular", pref ? "font-semibold text-rose-600" : "text-slate-500")}>希望 {fmtDateTime(r.preferredAt)}</div> : null}
                        </td>
                        <td className="whitespace-nowrap px-2 py-2 text-xs">{r.handler ? <>{r.handler}{r.lockedByOther ? <div className="text-amber-700">対応中</div> : null}</> : <span className="text-slate-400">—</span>}</td>
                        <td className="max-w-[160px] px-2 py-2 text-xs text-slate-600"><p className="line-clamp-2" title={r.memo ?? ""}>{r.memo ?? <span className="text-slate-400">—</span>}</p></td>
                        <td className="px-2 py-2 text-right">
                          {r.callState === "excluded" || r.callState === "done" ? (
                            <Link href={`/contacts/${r.contactId}`} className="text-xs text-accent-blue hover:underline">詳細</Link>
                          ) : (
                            <Button size="sm" variant={r.rank === "S" ? "accent" : "outline"} disabled={r.lockedByOther} asChild={!r.lockedByOther}
                              aria-label={`${r.name}様に架電する`}>
                              {r.lockedByOther ? <span>対応中</span> : <Link href={`/call-center?contact=${r.contactId}&scout=${view}`}><PhoneCall />架電</Link>}
                            </Button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {/* スマホ：カード */}
            <ul className="divide-y divide-border md:hidden">
              {rows.map((r) => (
                <li key={r.id} className={cn("flex items-start gap-3 px-3 py-3", flash.has(r.id) && "bg-amber-50")} data-testid="scout-card">
                  <RankBadge rank={r.rank} signals={r.signals} />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2"><Link href={`/contacts/${r.contactId}`} className="truncate font-medium">{r.name}</Link><Badge tone={CALL_STATE[r.callState].tone}>{CALL_STATE[r.callState].label}</Badge></div>
                    <div className="mt-0.5 text-xs text-slate-500">{[r.age !== null ? `${r.age}歳` : null, r.area].filter(Boolean).join("・") || "属性 未登録"}</div>
                    <div className="mt-1 flex flex-wrap gap-x-3 text-xs">
                      <span className="tabular text-slate-500">送信 {hm(r.sentAt) ?? "—"}</span>
                      <span className={r.openCount ? "text-blue-700" : "text-slate-400"}>{r.openCount ? `LP ${r.openCount}回` : "LPなし"}</span>
                      {r.interest ? <span className="text-emerald-700">{INTEREST_LABEL[r.interest]}</span> : null}
                    </div>
                  </div>
                  {r.callState === "untouched" || r.callState === "recall" ? (
                    <Button size="sm" variant={r.rank === "S" ? "accent" : "outline"} asChild={!r.lockedByOther} disabled={r.lockedByOther}>
                      {r.lockedByOther ? <span>対応中</span> : <Link href={`/call-center?contact=${r.contactId}&scout=${view}`}><PhoneCall />架電</Link>}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );
}
