"use client";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { ArrowLeft, Ban, CheckCheck, Loader2, MessageCircle, PhoneCall, RotateCcw, Send, Smartphone, UserRound } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Textarea } from "@/components/ui/input";
import { EmptyState, ErrorState } from "@/components/states";
import { createSupabaseBrowser } from "@/lib/supabase/client";
import { fmtDateTime } from "@/lib/format";
import { buildChatSms, SMS_BLOCK_LABEL, SMS_CHAT_MAX, smsSegments } from "@/lib/sms-chat";
import { releaseOptOut, sendChatSms } from "@/server/domain/sms/actions";
import { cn } from "@/lib/utils";
import { personalize } from "@/lib/dm-email";
import type { SmsTemplate } from "@/lib/sms-templates";
import { SmsTemplatePicker } from "./sms-template-picker";

export type SmsThreadRow = {
  key: string; contactId: string | null; name: string; pref: string | null; lastAt: string; unread: number;
  lastBody: string | null; lastDirection: "in" | "out" | null; assignee: string | null; optedOut?: boolean;
  /** DM への反応（P2-DM-23）。booked＝予約、call_wanted＝電話希望、replied＝SMS で返信、opened＝専用ページを開いた */
  dmReaction?: "booked" | "call_wanted" | "replied" | "opened" | null;
};
export type SmsMsg =
  | { id: string; kind: "sms"; direction: "in" | "out"; body: string; status: "received" | "sending" | "sent" | "failed"; at: string; deviceKey: string | null; sentBy?: string | null; errorCode?: string | null }
  | { id: string; kind: "dm"; direction: "out"; campaign: string; at: string; deviceKey: string | null; response: string | null; bookedSlot: string | null; openedAt: string | null };
export type SmsThreadData = { contactId: string | null; name: string; pref?: string | null; phoneMasked: string | null; blockReason: string | null; messages: SmsMsg[] };

// 自動更新はブラウザから DB の関数を直接呼ぶ（権限は DB 側で確認。画面ごと作り直すとサーバーの負荷が大きいため、dm-live と同じ）
const LIST_SEC = 15;
const THREAD_SEC = 8;

const ago = (iso: string, now: number) => {
  const m = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60_000));
  return m < 1 ? "たった今" : m < 60 ? `${m}分前` : m < 24 * 60 ? `${Math.floor(m / 60)}時間前` : fmtDateTime(iso);
};
const hrefOf = (t: { key: string }) => `/messages/${t.key}`;
const VIEWS = [{ id: "all", label: "すべて" }, { id: "unread", label: "未読" }, { id: "dm", label: "DM反応" }] as const;
const REACTION = {
  booked: { label: "予約", tone: "emerald" },
  call_wanted: { label: "電話希望", tone: "emerald" },
  replied: { label: "返信", tone: "amber" },
  opened: { label: "ページを開いた", tone: "blue" },
} as const;

/** 表示中だけ一定間隔で fn を呼ぶ（背面のタブでは止め、戻ったらすぐ呼ぶ） */
function usePoll(fn: () => void, sec: number) {
  const ref = useRef(fn);
  useEffect(() => { ref.current = fn; }, [fn]);
  useEffect(() => {
    const t = setInterval(() => { if (document.visibilityState === "visible") ref.current(); }, sec * 1000);
    const onVisible = () => { if (document.visibilityState === "visible") ref.current(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", onVisible); };
  }, [sec]);
}

export function SmsInbox({ threads: initial, selectedKey, thread, senderName, listError, templates = [], lastName = null, canManageTemplates = false, canReleaseOptOut = false }: {
  threads: SmsThreadRow[]; selectedKey: string | null; thread: SmsThreadData | null; senderName: string; listError?: boolean;
  templates?: SmsTemplate[]; lastName?: string | null; canManageTemplates?: boolean;
  /** 配信停止を解除できるか（管理者・PM。P2-DM-24） */
  canReleaseOptOut?: boolean;
}) {
  const [threads, setThreads] = useState(initial);
  const [view, setView] = useState<"all" | "unread" | "dm">("all");
  const [now, setNow] = useState(() => Date.now());
  // サーバーから新しい一覧が来たら置き換える（送信後の再読み込みなど）
  const [src, setSrc] = useState(initial);
  if (src !== initial) { setSrc(initial); setThreads(initial); }
  const reload = useCallback(async () => {
    const { data, error } = await createSupabaseBrowser().rpc("sms_threads", { p_unread: false, p_limit: 200 });
    if (!error && Array.isArray(data)) setThreads(data as SmsThreadRow[]);
    setNow(Date.now());
  }, []);
  usePoll(reload, LIST_SEC);

  const shown = threads.filter((t) => view === "all" || t.key === selectedKey || (view === "unread" ? t.unread > 0 : !!t.dmReaction));
  const unreadTotal = threads.reduce((n, t) => n + (t.unread > 0 ? 1 : 0), 0);

  return (
    <div data-page="sms" className="flex h-[calc(100dvh-3rem-3.5rem-env(safe-area-inset-bottom))] min-h-0 border-t border-border md:h-[calc(100dvh-3rem)]">
      {/* 会話の一覧（スマホでは会話を開いていないときだけ） */}
      <aside className={cn("flex min-h-0 w-full flex-col border-r border-border bg-white md:w-80 md:shrink-0 lg:w-96", selectedKey ? "hidden md:flex" : "flex")}>
        <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
          <div>
            <h1 className="text-base font-semibold">SMSのやり取り</h1>
            <p className="text-xs text-slate-500">{unreadTotal > 0 ? `未読のある会話 ${unreadTotal}件` : "未読はありません"}</p>
          </div>
          <div className="flex shrink-0 rounded-md text-xs ring-1 ring-border" role="group" aria-label="表示する会話">
            {VIEWS.map((v, i) => (
              <button key={v.id} type="button" onClick={() => setView(v.id)} aria-pressed={view === v.id}
                className={cn("px-2.5 py-1.5", i === 0 && "rounded-l-md", i === VIEWS.length - 1 && "rounded-r-md",
                  view === v.id ? "bg-primary text-white" : "bg-white text-slate-600 hover:bg-slate-50")}>{v.label}</button>
            ))}
          </div>
        </div>
        <ul className="min-h-0 flex-1 overflow-y-auto" data-testid="sms-thread-list">
          {listError ? <li className="p-4"><ErrorState title="読み込めませんでした" description="時間をおいて再読み込みしてください" /></li> : null}
          {!listError && !shown.length ? (
            <li className="p-4">
              <EmptyState title={view === "unread" ? "未読の会話はありません" : view === "dm" ? "DMに反応した人はいません" : "まだやり取りはありません"}
                description={view === "unread" ? undefined : "DM の専用ページを開いた人・予約した人・SMS で返信した人が、ここに並びます"} />
            </li>
          ) : null}
          {shown.map((t) => (
            <li key={t.key}>
              <Link href={hrefOf(t)} aria-current={t.key === selectedKey ? "page" : undefined}
                className={cn("flex gap-3 border-b border-border px-4 py-3 outline-none hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                  t.key === selectedKey && "bg-blue-50/60 hover:bg-blue-50/60")}>
                <span className={cn("mt-0.5 grid size-9 shrink-0 place-items-center rounded-full text-sm font-semibold",
                  t.contactId ? "bg-primary/10 text-primary" : "bg-slate-100 text-slate-500")}>
                  {t.contactId ? t.name.slice(0, 1) : <UserRound className="size-4" aria-hidden />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline justify-between gap-2">
                    <span className={cn("truncate text-sm", t.unread ? "font-semibold text-slate-900" : "font-medium text-slate-700")}>
                      {t.name}{t.contactId ? <span className="font-normal text-slate-500"> 様</span> : null}
                      {t.optedOut ? <Badge tone="rose" className="ml-1.5 align-middle">配信停止</Badge>
                        : t.dmReaction ? <Badge tone={REACTION[t.dmReaction].tone} className="ml-1.5 align-middle">{REACTION[t.dmReaction].label}</Badge> : null}
                    </span>
                    <span className="shrink-0 text-[11px] text-slate-500">{ago(t.lastAt, now)}</span>
                  </span>
                  <span className="mt-0.5 flex items-center gap-2">
                    <span className={cn("line-clamp-1 flex-1 text-xs", t.unread ? "text-slate-800" : "text-slate-500")}>
                      {t.lastDirection === "out" ? "あなた：" : ""}{t.lastBody ?? ""}
                    </span>
                    {t.unread ? <span className="grid min-w-5 place-items-center rounded-full bg-rose-600 px-1.5 text-[11px] font-semibold leading-5 text-white" aria-label={`未読 ${t.unread}件`}>{t.unread}</span> : null}
                  </span>
                  {t.assignee || t.pref ? <span className="mt-0.5 block text-[11px] text-slate-400">{[t.pref, t.assignee && `担当 ${t.assignee}`].filter(Boolean).join("・")}</span> : null}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </aside>

      {/* 会話 */}
      <section className={cn("min-h-0 min-w-0 flex-1 flex-col bg-slate-50", selectedKey ? "flex" : "hidden md:flex")}>
        {thread && selectedKey ? (
          <SmsThread key={selectedKey} threadKey={selectedKey} initial={thread} senderName={senderName} onChanged={reload}
            templates={templates} lastName={lastName} canManageTemplates={canManageTemplates} canReleaseOptOut={canReleaseOptOut} />
        ) : selectedKey ? (
          <div className="p-6"><ErrorState title="会話が見つかりません" description="一覧から選び直してください" action={<Link href="/messages" className="text-sm text-accent-blue underline">一覧に戻る</Link>} /></div>
        ) : (
          <div className="grid flex-1 place-items-center p-6 text-center text-sm text-slate-500">
            <div>
              <MessageCircle className="mx-auto mb-2 size-8 text-slate-300" aria-hidden />
              左の一覧から会話を選んでください
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

function DmEvent({ m }: { m: Extract<SmsMsg, { kind: "dm" }> }) {
  const res = m.response === "call_wanted" ? (m.bookedSlot ? `予約 ${fmtDateTime(m.bookedSlot)}` : "電話希望") : m.response === "opt_out" ? "配信停止" : m.openedAt ? "専用ページを開いた" : null;
  return (
    <div className="my-2 flex justify-center">
      <div className="flex max-w-[90%] flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-full bg-white px-3 py-1 text-[11px] text-slate-500 ring-1 ring-border">
        <span>一斉DM「{m.campaign}」を送信</span>
        <span className="tabular">{fmtDateTime(m.at)}</span>
        {m.deviceKey ? <span>端末{m.deviceKey}</span> : null}
        {res ? <Badge tone={m.response === "opt_out" ? "rose" : m.response === "call_wanted" ? "emerald" : "blue"}>{res}</Badge> : null}
      </div>
    </div>
  );
}

function Bubble({ m }: { m: Extract<SmsMsg, { kind: "sms" }> }) {
  const mine = m.direction === "out";
  return (
    <div className={cn("my-1.5 flex", mine ? "justify-end" : "justify-start")}>
      <div className={cn("max-w-[85%] sm:max-w-[70%]")}>
        <div className={cn("whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2 text-sm leading-relaxed",
          mine ? "rounded-br-md bg-primary text-white" : "rounded-bl-md bg-white text-slate-900 ring-1 ring-border",
          m.status === "failed" && "bg-rose-50 text-rose-900 ring-1 ring-rose-300")}>
          {m.body}
        </div>
        <div className={cn("mt-0.5 flex gap-2 px-1 text-[11px] text-slate-500", mine ? "justify-end" : "justify-start")}>
          <span className="tabular">{fmtDateTime(m.at)}</span>
          {m.deviceKey ? <span>端末{m.deviceKey}</span> : null}
          {mine && m.sentBy ? <span>{m.sentBy}</span> : null}
          {m.status === "sending" ? <span>送信中…</span> : null}
          {m.status === "failed" ? <span className="font-medium text-rose-700">送信できませんでした{m.errorCode ? `（${m.errorCode}）` : ""}</span> : null}
          {mine && m.status === "sent" ? <CheckCheck className="size-3.5 text-slate-400" aria-label="送信済み" /> : null}
        </div>
      </div>
    </div>
  );
}

const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

function SmsThread({ threadKey, initial, senderName, onChanged, templates, lastName, canManageTemplates, canReleaseOptOut }: {
  threadKey: string; initial: SmsThreadData; senderName: string; onChanged: () => void;
  templates: SmsTemplate[]; lastName: string | null; canManageTemplates: boolean; canReleaseOptOut: boolean;
}) {
  const [data, setData] = useState(initial);
  const [text, setText] = useState("");
  const [withSender, setWithSender] = useState(true);
  const [msg, setMsg] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [pending, start] = useTransition();
  const idem = useRef(newKey());
  const bottom = useRef<HTMLDivElement>(null);
  const unmatched = threadKey.startsWith("n/");
  const args = useMemo(() => (unmatched ? { p_message: threadKey.slice(2) } : { p_contact: threadKey }), [threadKey, unmatched]);

  const markRead = useCallback(async () => {
    const n = await createSupabaseBrowser().rpc("sms_mark_read", args);
    if (!n.error && Number(n.data) > 0) onChanged();
  }, [args, onChanged]);
  const reload = useCallback(async () => {
    const { data: d, error } = await createSupabaseBrowser().rpc("sms_thread", args);
    if (error || !d) return;
    const next = d as SmsThreadData;
    setData((prev) => {
      if (next.messages.some((m) => m.direction === "in" && !prev.messages.some((p) => p.id === m.id))) void markRead();
      return next;
    });
  }, [args, markRead]);
  usePoll(reload, THREAD_SEC);
  useEffect(() => { void markRead(); }, [markRead]);
  const count = data.messages.length;
  useEffect(() => { bottom.current?.scrollIntoView({ block: "end" }); }, [count]);

  const full = buildChatSms(text, senderName, withSender);
  const chars = [...full].length;
  const segs = text.trim() ? smsSegments(full) : 0;
  const tooLong = [...text].length > SMS_CHAT_MAX;
  const blocked = data.blockReason;

  const send = () => {
    if (!text.trim() || tooLong || pending || blocked || !data.contactId) return;
    const contactId = data.contactId;
    start(async () => {
      setMsg(null);
      const r = await sendChatSms({ contactId, body: text, idempotencyKey: idem.current, withSender });
      if (r.ok) {
        setText("");
        idem.current = newKey();
        setMsg(r.data.duplicate ? { tone: "ok", text: "送信済みです" }
          : { tone: "ok", text: `端末${r.data.deviceKey}から送りました（この端末の今日の送信 ${r.data.used}/${r.data.cap}通）${r.data.live ? "" : "※開発環境のため実際には送っていません"}` });
      } else {
        setMsg({ tone: "err", text: r.error });
      }
      await reload();
      onChanged();
    });
  };

  return (
    <>
      <header className="flex items-center gap-2 border-b border-border bg-white px-3 py-2.5 md:px-5">
        <Link href="/messages" className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 md:hidden" aria-label="一覧に戻る"><ArrowLeft className="size-5" /></Link>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-base font-semibold">{data.name}{data.contactId ? <span className="font-normal text-slate-500"> 様</span> : null}</h2>
          <p className="truncate text-xs text-slate-500">{[data.pref, data.phoneMasked].filter(Boolean).join("・")}</p>
        </div>
        {data.contactId ? (
          <div className="flex shrink-0 gap-1.5">
            <Link href={`/contacts/${data.contactId}`} className="inline-flex h-8 items-center gap-1 rounded-md px-2.5 text-xs text-slate-700 ring-1 ring-border hover:bg-slate-50">
              <UserRound className="size-3.5" aria-hidden /><span className="hidden sm:inline">顧客詳細</span>
            </Link>
            <Link href={`/call-center?contact=${data.contactId}`} className="inline-flex h-8 items-center gap-1 rounded-md bg-emerald-600 px-2.5 text-xs font-medium text-white hover:bg-emerald-700">
              <PhoneCall className="size-3.5" aria-hidden /><span className="hidden sm:inline">架電センター</span>
            </Link>
          </div>
        ) : null}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3 md:px-6" data-testid="sms-messages" aria-live="polite">
        {!data.messages.length ? <p className="py-10 text-center text-sm text-slate-500">まだメッセージはありません</p> : null}
        {data.messages.map((m) => (m.kind === "dm" ? <DmEvent key={`dm-${m.id}`} m={m} /> : <Bubble key={m.id} m={m} />))}
        <div ref={bottom} />
      </div>

      <div className="border-t border-border bg-white px-3 py-2.5 md:px-5">
        {blocked ? (
          <div className="flex flex-wrap items-center gap-2 rounded-md bg-slate-100 px-3 py-2 text-sm text-slate-700" data-testid="sms-blocked">
            <p className="flex min-w-0 flex-1 items-start gap-2">
              <Ban className="mt-0.5 size-4 shrink-0 text-slate-500" aria-hidden />{SMS_BLOCK_LABEL[blocked] ?? "このお客様には送れません"}
            </p>
            {blocked === "opted_out" && data.contactId && canReleaseOptOut ? (
              <ReleaseOptOutButton contactId={data.contactId} name={data.name} onDone={async () => { await reload(); onChanged(); }} />
            ) : null}
          </div>
        ) : (
          <form onSubmit={(e) => { e.preventDefault(); send(); }}>
            {/* 定型文（P2-DM-19）：押すと {姓} を相手の姓にして入れる。入れたあとに直してから送れる */}
            <SmsTemplatePicker templates={templates} className="mb-2" manageHref={canManageTemplates ? "/dm#sms-templates" : undefined}
              onPick={(t) => { setText(personalize(t.body, lastName)); document.getElementById("sms-text")?.focus(); }} />
            <label htmlFor="sms-text" className="sr-only">返信の文面</label>
            <textarea id="sms-text" value={text} onChange={(e) => setText(e.target.value)} rows={3}
              onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); send(); } }}
              placeholder="返信を入力"
              aria-describedby="sms-hint"
              className="block w-full resize-none rounded-md border border-border px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" />
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
              <label className="flex items-center gap-1.5 text-xs text-slate-600">
                <input type="checkbox" checked={withSender} onChange={(e) => setWithSender(e.target.checked)} className="size-4 accent-[var(--color-primary)]" />
                最後に「{senderName || "送信者名"}」を付ける
              </label>
              <span className={cn("text-xs tabular", tooLong ? "font-medium text-rose-700" : "text-slate-500")}>
                {chars}文字{segs ? `・${segs}通分` : ""}{segs > 1 ? "（70文字を超えると分割されます）" : ""}
              </span>
              <span id="sms-hint" className="hidden text-xs text-slate-400 md:inline">Ctrl＋Enter で送信</span>
              <Button type="submit" size="sm" className="ml-auto" disabled={!text.trim() || tooLong || pending} data-testid="sms-send">
                {pending ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}送信
              </Button>
            </div>
          </form>
        )}
        {msg ? <p role="status" className={cn("mt-1.5 flex items-center gap-1 text-xs", msg.tone === "ok" ? "text-emerald-700" : "text-rose-700")}>
          {msg.tone === "ok" ? <Smartphone className="size-3.5" aria-hidden /> : null}{msg.text}</p> : null}
      </div>
    </>
  );
}

/** 配信停止を解除するボタン（P2-DM-24）。確認の画面で理由を入れてから解除する。記録は DB に残る */
function ReleaseOptOutButton({ contactId, name, onDone }: { contactId: string; name: string; onDone: () => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("ご本人は停止を希望していない（返信の自動判定の誤り）");
  const [pending, start] = useTransition();
  return (
    <>
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)} data-testid="optout-release">
        <RotateCcw aria-hidden />配信停止を解除
      </Button>
      <Dialog open={open} onOpenChange={(o) => !pending && setOpen(o)}>
        <DialogContent title="配信停止を解除しますか？"
          description={`${name} 様に、また SMS・メールの DM を送れるようになります。ご本人が「停止」を希望していないことを確かめてから解除してください。解除した人・日時・理由は記録に残ります。`}>
          <form className="space-y-3" onSubmit={(e) => {
            e.preventDefault();
            if (!reason.trim() || pending) return;
            start(async () => {
              const r = await releaseOptOut({ contactId, reason });
              if (!r.ok) return void toast.error(r.error);
              toast.success(r.data.released > 0 ? "配信停止を解除しました" : "配信停止の記録はありませんでした");
              setOpen(false);
              await onDone();
            });
          }}>
            <Field label="解除する理由" htmlFor="optout-reason">
              <Textarea id="optout-reason" rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} required />
            </Field>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>やめる</Button>
              <Button type="submit" disabled={!reason.trim() || pending} data-testid="optout-release-confirm">
                {pending ? <Loader2 className="animate-spin" aria-hidden /> : <RotateCcw aria-hidden />}解除する
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
