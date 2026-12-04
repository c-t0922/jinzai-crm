"use client";
import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, BellOff, MessageCircle, PhoneCall, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { EmptyState } from "@/components/states";
import { fmtDateTime, fmtNum } from "@/lib/format";
import { createSupabaseBrowser } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

export type LiveRow = {
  id: string; contactId: string; name: string; pref: string | null; campaign: string;
  openedAt: string | null; lastOpenedAt: string | null; openCount: number;
  response: string; bookedSlot: string | null; replyText: string | null;
  activityAt: string; mine: boolean | null; assignee: string | null; calledAt: string | null;
};

// 自動更新はブラウザから DB の dm_live を直接呼ぶ（権限は DB 側の関数で確認）。
// 画面ごと作り直すとサーバー（Cloudflare 無料プランの CPU 上限）に負荷がかかり、配信中に全画面がエラーになったため（12/01）
const REFRESH_SEC = 15;
// 別のタブ・別のアプリを見ているときも通知のために取りに行く（ブラウザが背面のタブを間引くため実際は 1 分ほど）
const HIDDEN_REFRESH_SEC = 30;

const RESPONSE_TEXT: Record<string, string> = { call_wanted: "予約・電話希望がありました", replied: "SMS で返信がありました", opened: "専用ページを開きました" };

type NotifyState = "unsupported" | "default" | "granted" | "denied";
const notifyState = (): NotifyState => (typeof window === "undefined" || !("Notification" in window) ? "unsupported" : (Notification.permission as NotifyState));
const keyOf = (r: LiveRow) => `${r.id}:${r.activityAt}:${r.response}`;
const ago = (iso: string, now: number) => {
  const m = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
  return m < 1 ? "たった今" : m < 60 ? `${m}分前` : m < 24 * 60 ? `${Math.floor(m / 60)}時間前` : fmtDateTime(iso);
};

function Status({ r }: { r: LiveRow }) {
  if (r.response === "call_wanted") return r.bookedSlot ? <Badge tone="emerald">予約 {fmtDateTime(r.bookedSlot)}</Badge> : <Badge tone="emerald">電話希望</Badge>;
  if (r.response === "replied") return <Badge tone="amber">SMSで返信</Badge>;
  return <Badge tone="blue">ページを開いた</Badge>;
}

/** PC の通知（右下のポップアップ）を出す。押すとこのタブに戻り、架電センターでその人を開く */
function notifyNew(added: LiveRow[], go: (href: string) => void) {
  if (typeof window === "undefined" || !("Notification" in window) || Notification.permission !== "granted" || !added.length) return;
  const one = added.length === 1 ? added[0] : null;
  const n = new Notification(one ? `DMの反応：${one.name}様` : `DMの反応：${added.length}人`, {
    body: one ? `${RESPONSE_TEXT[one.response] ?? RESPONSE_TEXT.opened}${one.pref ? `（${one.pref}）` : ""}` : added.slice(0, 3).map((r) => `${r.name}様`).join("、") + (added.length > 3 ? " ほか" : ""),
    tag: "dm-live",
    requireInteraction: true,
  });
  n.onclick = () => {
    window.focus();
    if (one) go(`/call-center?contact=${one.contactId}`);
    n.close();
  };
}

/**
 * DM の反応のリアルタイム一覧（P2-DM-10）。表示中は 15 秒ごとに再取得し、新しく来た行を色付けして
 * タブのタイトルに件数を出し、許可されていれば PC に通知する（別の作業中でも気づけるように）。発信は架電センターで人が行う。
 */
export function DmLive({ rows: initialRows, hours, at: initialAt }: { rows: LiveRow[]; hours: number; at: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [{ rows, at }, setData] = useState({ rows: initialRows, at: initialAt });
  const [loadError, setLoadError] = useState(false);
  const [notify, setNotify] = useState<NotifyState>("unsupported");
  const busy = useRef(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- ブラウザの通知許可の状態を読む（サーバーでは分からない）
  useEffect(() => { setNotify(notifyState()); }, []);
  // 期間の切り替えなどでサーバーから新しい一覧が来たら置き換える
  // eslint-disable-next-line react-hooks/set-state-in-effect -- サーバーから届いた一覧との同期
  useEffect(() => { setData({ rows: initialRows, at: initialAt }); }, [initialRows, initialAt]);
  const seen = useRef<Set<string> | null>(null);
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [now, setNow] = useState(() => new Date(at).getTime());
  const baseTitle = useRef<string>("");

  useEffect(() => {
    // 再取得のたびに、前回までに無かった行を「新着」にする（初回は全件既読扱い）
    const keys = rows.map(keyOf);
    if (!seen.current) {
      seen.current = new Set(keys);
    } else {
      const added = keys.filter((k) => !seen.current!.has(k));
      added.forEach((k) => seen.current!.add(k));
      if (added.length) {
        setFresh((prev) => new Set([...prev, ...added]));
        notifyNew(rows.filter((r) => added.includes(keyOf(r))), (href) => router.push(href));
      }
    }
    setNow(new Date(at).getTime());
  }, [rows, at, router]);

  useEffect(() => {
    if (!baseTitle.current) baseTitle.current = document.title;
    document.title = fresh.size ? `(${fresh.size}) 新着 ${baseTitle.current}` : baseTitle.current;
  }, [fresh]);
  useEffect(() => () => { if (baseTitle.current) document.title = baseTitle.current; }, []);

  const reload = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      const { data, error } = await createSupabaseBrowser().rpc("dm_live", { p_hours: hours });
      if (error) { setLoadError(true); return; }
      setLoadError(false);
      setData({ rows: (data ?? []) as LiveRow[], at: new Date().toISOString() });
    } catch {
      setLoadError(true);
    } finally {
      busy.current = false;
    }
  }, [hours]);

  useEffect(() => {
    // 表示中は 15 秒ごと、背面（通知のため）は 30 秒ごと。取得はブラウザ→DB なのでサーバーの負荷はかからない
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

  const askNotify = async () => {
    if (!("Notification" in window)) return;
    const p = await Notification.requestPermission();
    setNotify(p as NotifyState);
    if (p === "granted") new Notification("DMの反応の通知をオンにしました", { body: "この画面をタブで開いておくと、反応があったときにお知らせします", tag: "dm-live-test" });
  };

  const notCalled = rows.filter((r) => !r.calledAt).length;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <span className="rounded-md bg-white px-3 py-1.5 ring-1 ring-border">未架電 <strong className="tabular text-primary">{fmtNum(notCalled)}</strong> 人 ／ 表示 {fmtNum(rows.length)} 人</span>
        <div className="flex items-center gap-1 text-xs" role="group" aria-label="表示する期間">
          {[{ h: 24, l: "24時間" }, { h: 72, l: "3日" }, { h: 168, l: "7日" }].map((o) => (
            <Link key={o.h} href={`/dm-live?h=${o.h}`} className={cn("rounded-md px-2 py-1 ring-1 ring-border", hours === o.h ? "bg-primary text-white ring-primary" : "bg-white text-slate-600 hover:bg-slate-50")}>{o.l}</Link>
          ))}
        </div>
        {fresh.size ? <button type="button" className="text-xs text-accent-blue underline" onClick={() => setFresh(new Set())}>新着 {fresh.size} 件を確認済みにする</button> : null}
        {notify === "granted" ? (
          <span className="inline-flex items-center gap-1 text-xs text-emerald-700" data-testid="dm-notify-on"><Bell className="size-3.5" aria-hidden /> PC に通知します</span>
        ) : notify === "default" ? (
          <button type="button" onClick={() => void askNotify()} data-testid="dm-notify" className="inline-flex h-8 items-center gap-1.5 rounded-md bg-primary px-3 text-xs font-medium text-white hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <Bell className="size-3.5" aria-hidden /> 反応を PC に通知する
          </button>
        ) : notify === "denied" ? (
          <span className="inline-flex items-center gap-1 text-xs text-amber-700" title="アドレス欄の左の鍵マーク →「通知」を「許可」にしてください"><BellOff className="size-3.5" aria-hidden /> 通知がブロックされています（アドレス欄の左のマーク →「通知」を許可）</span>
        ) : null}
        {loadError ? <span className="text-xs text-rose-600" role="alert">更新できませんでした（自動でやり直します）</span> : null}
        <button type="button" onClick={() => start(() => reload())} className="ml-auto inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-slate-500 hover:bg-white" aria-label="今すぐ更新">
          <RefreshCw className={cn("size-3.5", pending && "animate-spin")} aria-hidden /> {REFRESH_SEC}秒ごとに自動更新
        </button>
      </div>
      <Card>
        <CardContent className="p-0">
          {!rows.length ? (
            <EmptyState title="まだ反応はありません" description="DM の専用ページが開かれると、ここに自動で表示されます（この画面を開いたままにしてください）" />
          ) : (
            <Table>
              <THead><tr><TH>開いた・反応した時刻</TH><TH>氏名</TH><TH>状態</TH><TH>閲覧</TH><TH>配信</TH><TH>担当</TH><TH className="text-right">架電</TH></tr></THead>
              <TBody>
                {rows.map((r) => {
                  const isNew = fresh.has(keyOf(r));
                  return (
                    <TR key={r.id} className={cn(isNew && "bg-amber-50")} data-testid="dm-live-row">
                      <TD className="tabular text-xs">
                        {isNew ? <Badge tone="rose" className="mr-1">新着</Badge> : null}
                        <span title={fmtDateTime(r.activityAt)}>{ago(r.activityAt, now)}</span>
                      </TD>
                      <TD><Link href={`/contacts/${r.contactId}`} className="font-medium hover:text-accent-blue">{r.name}</Link>{r.pref ? <span className="ml-1 text-xs text-slate-500">{r.pref}</span> : null}</TD>
                      <TD className="max-w-64 text-xs"><Status r={r} />{r.replyText ? <Link href={`/messages/${r.contactId}`} className="mt-0.5 block truncate text-slate-600 hover:text-accent-blue hover:underline" title={`${r.replyText}（SMSのやり取りを開く）`}>「{r.replyText}」</Link> : null}</TD>
                      <TD className="tabular text-xs">{r.openCount ? `${fmtNum(r.openCount)}回` : "—"}</TD>
                      <TD className="max-w-40 truncate text-xs text-slate-600" title={r.campaign}>{r.campaign}</TD>
                      <TD className="text-xs">{r.assignee ?? <span className="text-amber-700">未割当</span>}</TD>
                      <TD className="text-right">
                        {r.calledAt ? <span className="mr-2 text-xs text-slate-500">架電済み {ago(r.calledAt, now)}</span> : null}
                        <Link href={`/messages/${r.contactId}`} data-testid="dm-live-sms"
                          className="mr-1.5 inline-flex h-8 items-center gap-1.5 rounded-md border border-border bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                          <MessageCircle className="size-3.5" aria-hidden /> SMS
                        </Link>
                        <Link href={`/call-center?contact=${r.contactId}`} data-testid="dm-live-call"
                          className={cn("inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                            r.calledAt ? "border border-border bg-white text-slate-700 hover:bg-slate-50" : "bg-primary text-white hover:bg-primary/90")}>
                          <PhoneCall className="size-3.5" aria-hidden /> 架電センターで開く
                        </Link>
                      </TD>
                    </TR>
                  );
                })}
              </TBody>
            </Table>
          )}
        </CardContent>
      </Card>
      <p className="text-xs text-slate-500">発信は架電センターで「発信」を押したときだけ行います（自動では発信しません）。予約した人は、予約時刻から架電センターの順番にも並びます。</p>
    </div>
  );
}
