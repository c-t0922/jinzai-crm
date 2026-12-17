"use client";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Bell, BellOff, Loader2, PhoneCall, RefreshCw, UserCheck } from "lucide-react";
import { Badge, type Tone } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { EmptyState } from "@/components/states";
import { fmtDateTime, fmtNum } from "@/lib/format";
import { createSupabaseBrowser } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";
import { CHANNEL_BASIS_LABEL, CONTACT_METHOD_LABEL, INQUIRY_STATUS_LABEL, shortUrl, type InquiryStatus } from "@/lib/web-inquiry";
import { updateInquiry } from "@/server/domain/inquiries/actions";

export type InquiryRow = {
  id: string; receivedAt: string; submittedAt: string; contactId: string | null; name: string | null;
  firstChannel: string; firstBasis: keyof typeof CHANNEL_BASIS_LABEL; lastChannel: string;
  landingUrl: string | null; articleTitle: string | null; articleId: string | null; consultation: string | null;
  contactMethod: keyof typeof CONTACT_METHOD_LABEL | null; contactTime: string | null;
  status: InquiryStatus; assigneeId: string | null; assignee: string | null; firstResponseAt: string | null;
  apptScheduled: number; apptNext: string | null; apptDone: number; placed: number; consent: boolean;
};
export type ChannelInfo = { label: string; category: string };
export type InquiryFilter = { status: string | null; group: string | null; test: boolean };

const REFRESH_SEC = 15;
const HIDDEN_REFRESH_SEC = 30;
const PAGE = 50;

export const STATUS_TONE: Record<InquiryStatus, Tone> = { new: "rose", in_progress: "amber", contacted: "blue", closed: "emerald", invalid: "slate" };

type NotifyState = "unsupported" | "default" | "granted" | "denied";
const notifyState = (): NotifyState => (typeof window === "undefined" || !("Notification" in window) ? "unsupported" : (Notification.permission as NotifyState));

export function ChannelBadge({ code, channels, basis }: { code: string; channels: Record<string, ChannelInfo>; basis?: keyof typeof CHANNEL_BASIS_LABEL }) {
  const c = channels[code];
  const tone: Tone = !c ? "slate" : c.category === "generative_ai" ? "violet" : c.category === "existing" ? "navy" : c.category === "unknown" ? "slate" : "blue";
  return (
    <span className="inline-flex flex-col items-start gap-0.5">
      <Badge tone={tone}>{c?.label ?? code}</Badge>
      {basis ? <span className="text-[10px] text-slate-500">根拠：{CHANNEL_BASIS_LABEL[basis] ?? basis}</span> : null}
    </span>
  );
}

/** 経過時間（SLA を超えた未対応は赤） */
function Elapsed({ r, now, sla }: { r: InquiryRow; now: number; sla: number }) {
  const m = Math.max(0, Math.floor((now - new Date(r.receivedAt).getTime()) / 60_000));
  const text = m < 1 ? "たった今" : m < 60 ? `${m}分前` : m < 24 * 60 ? `${Math.floor(m / 60)}時間前` : `${Math.floor(m / 1440)}日前`;
  const late = r.status === "new" && m >= sla;
  return <span className={cn("text-[11px]", late ? "font-semibold text-rose-700" : "text-slate-500")}>{text}{late ? "・未対応" : ""}</span>;
}

/**
 * 新規反響（Web 問い合わせ）の一覧（P4-02）。表示中は 15 秒ごとにブラウザ→DB で再取得し（サーバー負荷なし）、
 * 新しい問い合わせを色付け・タブの題名に件数・許可されていれば PC に通知する。
 */
export function InquiryList({ rows: initialRows, channels, filter, slaMinutes, at, meId }: {
  rows: InquiryRow[]; channels: Record<string, ChannelInfo>; filter: InquiryFilter; slaMinutes: number; at: string; meId: string;
}) {
  const router = useRouter();
  const [rows, setRows] = useState(initialRows);
  const [hasMore, setHasMore] = useState(initialRows.length >= PAGE);
  const [loadError, setLoadError] = useState(false);
  const [now, setNow] = useState(() => new Date(at).getTime());
  const [notify, setNotify] = useState<NotifyState>("unsupported");
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [pending, start] = useTransition();
  const [busyId, setBusyId] = useState<string | null>(null);
  const seen = useRef<Set<string>>(new Set(initialRows.map((r) => r.id)));
  const busy = useRef(false);
  const baseTitle = useRef("");

  // eslint-disable-next-line react-hooks/set-state-in-effect -- ブラウザの通知許可の状態を読む（サーバーでは分からない）
  useEffect(() => { setNotify(notifyState()); }, []);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- 絞り込みの切り替えでサーバーから来た一覧に置き換える
  useEffect(() => { setRows(initialRows); setHasMore(initialRows.length >= PAGE); seen.current = new Set(initialRows.map((r) => r.id)); }, [initialRows]);

  useEffect(() => {
    if (!baseTitle.current) baseTitle.current = document.title;
    document.title = fresh.size ? `(${fresh.size}) 新着 ${baseTitle.current}` : baseTitle.current;
  }, [fresh]);
  useEffect(() => () => { if (baseTitle.current) document.title = baseTitle.current; }, []);

  const rpcArgs = useCallback((before?: InquiryRow) => ({
    p_status: filter.status, p_group: filter.group, p_test: filter.test,
    p_before: before?.receivedAt ?? null, p_before_id: before?.id ?? null, p_limit: PAGE,
  }), [filter]);

  const reload = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const { data, error } = await createSupabaseBrowser().rpc("web_inquiry_list", rpcArgs());
      if (error) { setLoadError(true); return; }
      setLoadError(false);
      const next = (data ?? []) as InquiryRow[];
      const added = next.filter((r) => !seen.current.has(r.id));
      added.forEach((r) => seen.current.add(r.id));
      setRows((prev) => {
        // 1 ページ目を最新に置き換え、2 ページ目以降（もっと見るで読んだ分）は残す
        const ids = new Set(next.map((r) => r.id));
        return [...next, ...prev.slice(PAGE).filter((r) => !ids.has(r.id))];
      });
      setNow(Date.now());
      if (added.length) {
        setFresh((p) => new Set([...p, ...added.map((r) => r.id)]));
        if (typeof Notification !== "undefined" && Notification.permission === "granted") {
          const n = new Notification(added.length === 1 ? "新しい問い合わせがあります" : `新しい問い合わせが ${added.length} 件あります`, {
            body: added.slice(0, 3).map((r) => `${channels[r.firstChannel]?.label ?? "流入元不明"}・希望：${r.contactMethod ? CONTACT_METHOD_LABEL[r.contactMethod] : "未取得"}`).join("\n"),
            tag: "web-inquiry",
            requireInteraction: true,
          });
          n.onclick = () => { window.focus(); router.push(`/inquiries/${added[0].id}`); n.close(); };
        }
      }
    } catch {
      setLoadError(true);
    } finally {
      busy.current = false;
    }
  }, [rpcArgs, channels, router]);

  useEffect(() => {
    let last = Date.now();
    const tick = () => {
      const wait = (document.visibilityState === "visible" ? REFRESH_SEC : HIDDEN_REFRESH_SEC) * 1000;
      if (Date.now() - last >= wait - 500) { last = Date.now(); void reload(); }
    };
    const t = setInterval(tick, REFRESH_SEC * 1000);
    const onVisible = () => { if (document.visibilityState === "visible") { last = Date.now(); void reload(); } };
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", onVisible); };
  }, [reload]);

  const more = () => start(async () => {
    const { data, error } = await createSupabaseBrowser().rpc("web_inquiry_list", rpcArgs(rows[rows.length - 1]));
    if (error) return void toast.error("続きを読み込めませんでした");
    const next = (data ?? []) as InquiryRow[];
    next.forEach((r) => seen.current.add(r.id));
    setRows((p) => [...p, ...next]);
    setHasMore(next.length >= PAGE);
  });

  const act = (id: string, action: "take" | "responded") => {
    setBusyId(id);
    start(async () => {
      const r = await updateInquiry(id, { action });
      setBusyId(null);
      if (!r.ok) return void toast.error(r.error);
      toast.success(action === "take" ? "担当になりました" : "初回対応を記録しました");
      await reload();
    });
  };

  const askNotify = async () => {
    if (!("Notification" in window)) return;
    const p = await Notification.requestPermission();
    setNotify(p as NotifyState);
    if (p === "granted") new Notification("問い合わせの通知をオンにしました", { body: "この画面をタブで開いておくと、新しい問い合わせをお知らせします", tag: "web-inquiry-test" });
  };

  const open = rows.filter((r) => r.status === "new").length;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className="rounded-md bg-white px-3 py-1.5 ring-1 ring-border">未対応 <strong className="tabular text-rose-700">{fmtNum(open)}</strong> 件 ／ 表示 {fmtNum(rows.length)} 件</span>
        {fresh.size ? <button type="button" className="text-xs text-accent-blue underline" onClick={() => setFresh(new Set())}>新着 {fresh.size} 件を確認済みにする</button> : null}
        {notify === "granted" ? (
          <span className="inline-flex items-center gap-1 text-xs text-emerald-700"><Bell className="size-3.5" aria-hidden /> PC に通知します</span>
        ) : notify === "default" ? (
          <button type="button" onClick={() => void askNotify()} className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-white hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Bell className="size-3.5" aria-hidden /> 問い合わせを PC に通知する
          </button>
        ) : notify === "denied" ? (
          <span className="inline-flex items-center gap-1 text-xs text-amber-700"><BellOff className="size-3.5" aria-hidden /> 通知がブロックされています（アドレス欄の左のマーク →「通知」を許可）</span>
        ) : null}
        {loadError ? <span className="text-xs text-rose-600" role="alert">更新できませんでした（自動でやり直します）</span> : null}
        <button type="button" onClick={() => start(() => reload())} className="ml-auto inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-slate-500 hover:bg-white" aria-label="今すぐ更新">
          <RefreshCw className={cn("size-3.5", pending && "animate-spin")} aria-hidden /> {REFRESH_SEC}秒ごとに自動更新
        </button>
      </div>
      <Card>
        <CardContent className="p-0">
          {!rows.length ? (
            <EmptyState
              title={filter.test ? "テスト送信はまだありません" : "該当する問い合わせはありません"}
              description={filter.test ? "テスト用の API キーで送ると、ここに表示されます（顧客は作られません）" : "HP・LP・記事メディアから問い合わせが届くと、ここに自動で表示されます"}
            />
          ) : (
            <div className="overflow-x-auto">
              <Table data-testid="inquiry-table">
                <THead>
                  <tr>
                    <TH>問い合わせ日時</TH><TH>顧客名</TH><TH>流入経路</TH><TH>流入記事・LP</TH><TH>相談内容</TH><TH>希望の連絡</TH>
                    <TH>対応状況</TH><TH>担当者</TH><TH>初回対応</TH><TH>面談予約</TH><TH>面談実施</TH><TH>成約</TH><TH className="text-right">操作</TH>
                  </tr>
                </THead>
                <TBody>
                  {rows.map((r) => (
                    <TR key={r.id} data-testid="inquiry-row" className={cn(fresh.has(r.id) && "bg-amber-50")}>
                      <TD className="whitespace-nowrap text-xs tabular">
                        {fresh.has(r.id) ? <Badge tone="rose" className="mr-1">新着</Badge> : null}
                        <Link href={`/inquiries/${r.id}`} className="hover:text-accent-blue hover:underline">{fmtDateTime(r.receivedAt)}</Link>
                        <div><Elapsed r={r} now={now} sla={slaMinutes} /></div>
                      </TD>
                      <TD className="whitespace-nowrap">
                        <Link href={`/inquiries/${r.id}`} className="font-medium hover:text-accent-blue">{r.name ?? (filter.test ? "（テスト）" : "—")}</Link>
                        {!r.consent && !filter.test ? <div><Badge tone="amber">連絡の同意なし</Badge></div> : null}
                      </TD>
                      <TD><ChannelBadge code={r.firstChannel} channels={channels} basis={r.firstBasis} />{r.lastChannel !== r.firstChannel ? <div className="mt-0.5 text-[10px] text-slate-500">最終：{channels[r.lastChannel]?.label ?? r.lastChannel}</div> : null}</TD>
                      <TD className="max-w-48 text-xs">
                        {r.articleTitle ? <div className="truncate font-medium" title={r.articleTitle}>{r.articleTitle}</div> : null}
                        <div className="truncate text-slate-500" title={r.landingUrl ?? ""}>{shortUrl(r.landingUrl) ?? "未取得"}</div>
                      </TD>
                      <TD className="max-w-56 text-xs"><span className="line-clamp-2" title={r.consultation ?? ""}>{r.consultation ?? <span className="text-slate-400">未取得</span>}</span></TD>
                      <TD className="max-w-40 text-xs">{r.contactMethod ? <strong>{CONTACT_METHOD_LABEL[r.contactMethod]}</strong> : <span className="text-slate-400">未取得</span>}{r.contactTime ? <div className="truncate text-slate-600" title={r.contactTime}>{r.contactTime}</div> : null}</TD>
                      <TD><Badge tone={STATUS_TONE[r.status]}>{INQUIRY_STATUS_LABEL[r.status]}</Badge></TD>
                      <TD className="whitespace-nowrap text-xs">{r.assignee ?? <span className="text-amber-700">未割当</span>}</TD>
                      <TD className="whitespace-nowrap text-xs tabular">{r.firstResponseAt ? fmtDateTime(r.firstResponseAt) : <span className="text-slate-400">未対応</span>}</TD>
                      <TD className="whitespace-nowrap text-xs">{r.apptNext ? <Badge tone="blue">予約 {fmtDateTime(r.apptNext)}</Badge> : r.apptScheduled ? <Badge tone="blue">予約あり</Badge> : <span className="text-slate-400">なし</span>}</TD>
                      <TD className="whitespace-nowrap text-xs">{r.apptDone ? <Badge tone="emerald">実施 {r.apptDone}回</Badge> : <span className="text-slate-400">未実施</span>}</TD>
                      <TD className="whitespace-nowrap text-xs">{r.placed ? <Badge tone="emerald">成約</Badge> : <span className="text-slate-400">—</span>}</TD>
                      <TD className="whitespace-nowrap text-right">
                        {!filter.test && !r.assigneeId ? (
                          <button type="button" disabled={pending} onClick={() => act(r.id, "take")}
                            className="mr-1.5 inline-flex h-8 items-center gap-1 rounded-md border border-border bg-white px-2.5 text-xs font-medium hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
                            {busyId === r.id ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <UserCheck className="size-3.5" aria-hidden />} 担当する
                          </button>
                        ) : null}
                        {!filter.test && !r.firstResponseAt && (r.assigneeId === meId || !r.assigneeId) ? (
                          <button type="button" disabled={pending} onClick={() => act(r.id, "responded")}
                            className="mr-1.5 inline-flex h-8 items-center rounded-md border border-border bg-white px-2.5 text-xs font-medium hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
                            連絡した
                          </button>
                        ) : null}
                        {r.contactId && r.consent ? (
                          <Link href={`/call-center?contact=${r.contactId}`} className="inline-flex h-8 items-center gap-1 rounded-md bg-primary px-2.5 text-xs font-medium text-white hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                            <PhoneCall className="size-3.5" aria-hidden /> 架電センター
                          </Link>
                        ) : null}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
      {hasMore ? (
        <div className="flex justify-center">
          <button type="button" onClick={more} disabled={pending} className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-white px-4 text-sm hover:bg-slate-50 disabled:opacity-50">
            {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null} もっと見る
          </button>
        </div>
      ) : null}
    </div>
  );
}
