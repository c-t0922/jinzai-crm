"use client";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, useTransition } from "react";
import Link from "next/link";
import { toast } from "sonner";
import {
  AlertTriangle, ArrowRight, CalendarClock, CheckCircle2, ExternalLink, Headphones, History, Keyboard, Loader2, Mic, MicOff,
  Copy, MessageCircle, Phone, PhoneCall, PhoneMissed, PhoneOff, RefreshCw, SkipForward, Sparkles, WifiOff,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { ConsentBadge, ResultBadge, QueueBadge, SOURCE_LABEL, INTENT_LABEL, CATEGORY_TONE } from "@/components/status";
import { EmptyState } from "@/components/states";
import { cn } from "@/lib/utils";
import { fmtDate, fmtDateTime, fmtDuration } from "@/lib/format";
import { BLOCK_REASON_LABEL, fieldsFor, validateResult, type ResultMaster, type SaveResultInput } from "@/lib/call-result";
import { fromLocalInput, recallPresets } from "@/lib/datetime-local";
import {
  endCall, getQueue, getSidePanel, heartbeat, nextContact, openContact, releaseContact, reportCallStatus, saveDraft, saveResult, startCall, todayStats,
  type ContactCard,
} from "@/server/domain/calls/actions";
import { VOICEMAIL_BLOCK_LABEL } from "@/lib/voicemail-labels";
import { ManualDevice, MockDevice, type CallDevice, type DeviceStatus } from "./mock-device";
import { clearLocalDraft, pushPending, readLocalDraft, readPending, writeLocalDraft, writePending } from "./pending-queue";

type QueueItem = {
  id: string; name: string; area: string | null; queueState: string; nextCallAt: string | null; callCount: number;
  lastCallResult: string | null; rank: number; source: string; lockedByOther: boolean; scoutRank?: string; openCount?: number;
};
type Queue = { items: QueueItem[]; counts: Record<string, number> };
type Tab = "today" | "recall" | "new" | "untouched" | "scout";
type CallState = {
  callLogId: string; status: "dialing" | DeviceStatus; startedAt: number; answeredAt: number | null; endedAt: number | null;
  displayNumber: string; isDemo: boolean; muted: boolean;
};
type FormState = {
  resultCode: string | null;
  hearing: { currentJob?: string; desiredTiming?: string; desiredJob?: string; desiredArea?: string };
  memo: string;
  nextCallAt: string;
  appt: { at: string; method: "online" | "phone" | "visit"; url: string; advisor: string; note: string };
};
const EMPTY_FORM: FormState = { resultCode: null, hearing: {}, memo: "", nextCallAt: "", appt: { at: "", method: "online", url: "", advisor: "", note: "" } };

const TABS: { key: Tab; label: string }[] = [
  { key: "today", label: "本日" },
  { key: "recall", label: "再架電" },
  { key: "new", label: "新規反響" },
  { key: "untouched", label: "未対応" },
];

/** 本日の架電（朝のスカウトSMS）から来たときの左のタブ（P1-SCOUT-05） */
const SCOUT_TAB: { key: Tab; label: string } = { key: "scout", label: "本日の架電" };
const SCOUT_RANK_TONE: Record<string, string> = { S: "bg-rose-600 text-white", A: "bg-amber-500 text-white", B: "bg-sky-600 text-white", C: "bg-slate-200 text-slate-700" };

const ACTION_LABEL: Record<string, string> = {
  recall: "再架電を予約しました",
  appointment: "アポイントを登録し、担当者へ引き継ぎました",
  suppressed: "架電禁止リストに登録しました",
  closed: "対応を終了しました",
  invalid_phone: "電話番号を無効にしました",
  consent_review: "利用許諾の確認タスクを作成しました",
};

/** 結果ボタンのまとまり（カテゴリ→見出し）。並び順はマスタの表示順 */
const RESULT_GROUPS: { label: string; categories: string[] }[] = [
  { label: "つながらない", categories: ["unreachable"] },
  { label: "つながった", categories: ["progress", "success"] },
  { label: "終了・停止", categories: ["stop", "review", "untouched"] },
];

function uuid() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
function isTyping(el: EventTarget | null) {
  const t = el as HTMLElement | null;
  return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
}

export function CallCenter(props: {
  masters: ResultMaster[];
  scripts: { id: string; title: string; body: string }[];
  advisors: { id: string; name: string }[];
  ctiMode: string;
  isDemo: boolean;
  callingHours?: { enforce: boolean; days: number[]; start: string; end: string };
  initialContactId?: string;
  userName: string;
  memoTemplates?: string[];
  /** 本日の架電から開いたとき：次の顧客をこの一覧の優先順（S→A→B→C）で出す */
  scoutView?: string;
}) {
  const { masters, scripts, advisors, isDemo, scoutView } = props;
  const tabs = useMemo(() => (scoutView ? [SCOUT_TAB, ...TABS] : TABS), [scoutView]);
  const tabArg = useCallback((t: Tab) => (t === "scout" ? `scout:${scoutView ?? "today"}` : t), [scoutView]);
  const manual = props.ctiMode === "manual";
  const [tab, setTab] = useState<Tab>(props.scoutView ? "scout" : "today");
  const [queue, setQueue] = useState<Queue | null>(null);
  const [queueError, setQueueError] = useState(false);
  const [contact, setContact] = useState<ContactCard | null>(null);
  // 手持ち電話の運用で大きく見せる番号（伏せ字の場合は出さず、従来の「発信」で表示する）
  const bigPhone = contact?.phones[0]?.display && !contact.phones[0].display.includes("*") ? contact.phones[0].display : null;
  const [blockReason, setBlockReason] = useState<string | null>(null);
  const [loadingContact, setLoadingContact] = useState(false);
  const [noMore, setNoMore] = useState(false);
  const [call, setCall] = useState<CallState | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState(0);
  const online = useSyncExternalStore(
    (cb) => {
      window.addEventListener("online", cb);
      window.addEventListener("offline", cb);
      return () => {
        window.removeEventListener("online", cb);
        window.removeEventListener("offline", cb);
      };
    },
    () => navigator.onLine,
    () => true,
  );
  const [stats, setStats] = useState<{ calls: number; connects: number; appointments: number; goalAppointments: number | null; monthAppointments: number } | null>(null);
  const [scriptId, setScriptId] = useState<string | null>(scripts[0]?.id ?? null);
  const [centerTab, setCenterTab] = useState<"script" | "history">("script");
  const [mics, setMics] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [showKeys, setShowKeys] = useState(false);
  // 保存のたびに増やし、実績の数字に小さなアニメーションをかける（気持ちの良いフィードバック）
  const [bump, setBump] = useState(0);
  const presets = useMemo(() => recallPresets(new Date(now), props.callingHours ?? undefined), [now, props.callingHours]);
  const [, startTransition] = useTransition();

  const device = useRef<CallDevice>(manual ? new ManualDevice() : new MockDevice());
  const dialKey = useRef<string>(uuid());
  const saveKey = useRef<string>(uuid());
  const dirty = useRef(false);
  const formRef = useRef(form);
  useEffect(() => {
    formRef.current = form;
  }, [form]);

  const master = useMemo(() => masters.find((m) => m.code === form.resultCode), [masters, form.resultCode]);
  const fields = fieldsFor(master);
  const inCall = !!call && (call.status === "dialing" || call.status === "ringing" || call.status === "in_progress");

  // ---------- データ取得 ----------
  const loadQueue = useCallback(async (t: Tab) => {
    const r = await getQueue(tabArg(t));
    if (r.ok) {
      setQueue(r.data as Queue);
      setQueueError(false);
    } else setQueueError(true);
  }, [tabArg]);
  const loadStats = useCallback(async () => {
    const r = await todayStats();
    if (r.ok) setStats(r.data);
  }, []);
  /** キューと実績を 1 回の通信で更新 */
  const loadSide = useCallback(async (t: Tab) => {
    const r = await getSidePanel(tabArg(t));
    if (r.ok) {
      setQueue(r.data.queue as Queue);
      setQueueError(false);
      setStats(r.data.stats);
    } else setQueueError(true);
  }, [tabArg]);

  const resetForContact = useCallback((c: ContactCard | null) => {
    setCall(null);
    setErrors({});
    dialKey.current = uuid();
    saveKey.current = uuid();
    dirty.current = false;
    const local = c ? readLocalDraft<FormState>(c.id) : null;
    const server = (c?.draft as FormState | null) ?? null;
    setForm(local ?? server ?? EMPTY_FORM);
    setCenterTab("script");
  }, []);

  // 顧客の読み込みは最後に要求したものだけを反映する（連打・二重実行で古い応答が画面を上書きしないように）
  const loadSeq = useRef(0);
  const loadNext = useCallback(
    async (skip?: string | null) => {
      const seq = ++loadSeq.current;
      setLoadingContact(true);
      const r = await nextContact(skip ?? null, scoutView ?? null);
      if (seq !== loadSeq.current) return;
      setLoadingContact(false);
      if (!r.ok) {
        toast.error("次の顧客を取得できませんでした。通信状態を確認してください。");
        return;
      }
      setContact(r.data.contact);
      setBlockReason(null);
      setNoMore(!r.data.contact);
      resetForContact(r.data.contact);
    },
    [resetForContact, scoutView],
  );

  const open = useCallback(
    async (id: string) => {
      if (inCall) return toast.warning("通話中は顧客を切り替えられません");
      const seq = ++loadSeq.current;
      setLoadingContact(true);
      const r = await openContact(id);
      if (seq !== loadSeq.current) return;
      setLoadingContact(false);
      if (!r.ok) {
        toast.error(r.error === "locked_by_other" ? "他の担当者が対応中です" : "この顧客を開けませんでした");
        return;
      }
      setContact(r.data.contact);
      setBlockReason(r.data.blockReason ?? null);
      setNoMore(false);
      resetForContact(r.data.contact);
    },
    [inCall, resetForContact],
  );

  // 初回はキューより先に「次の顧客」を取得する（サーバーアクションは順番に処理されるため）。タブ切替時のみここで取得
  const tabMounted = useRef(false);
  useEffect(() => {
    if (!tabMounted.current) {
      tabMounted.current = true;
      return;
    }
    // サーバーからの取得開始（読み込み中表示の更新を含む）。外部データとの同期なので effect で行う
    loadQueue(tab);
  }, [tab, loadQueue]);

  const booted = useRef(false);
  useEffect(() => {
    // 開発時の StrictMode で 2 回実行されてもロックを二重取得しない
    if (booted.current) return;
    booted.current = true;
    // localStorage はクライアントでしか読めないため、マウント後に反映する（SSR との不一致を避ける）
    setPending(readPending().length);
    // 初回の顧客取得（外部データとの同期）
    // 顧客を先に表示し、キューと実績はその後にまとめて取得する
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void (props.initialContactId ? open(props.initialContactId) : loadNext()).then(() => loadSide(tab));
    navigator.mediaDevices
      ?.enumerateDevices?.()
      .then((d) => setMics(d.filter((x) => x.kind === "audioinput").length))
      .catch(() => setMics(0));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 通話時間表示・通話中は操作扱い（自動ログアウトしない）
  useEffect(() => {
    if (!inCall) return;
    const t = setInterval(() => {
      setNow(Date.now());
      window.dispatchEvent(new Event("crm:activity"));
    }, 1000);
    return () => clearInterval(t);
  }, [inCall]);

  // ロックのハートビート
  useEffect(() => {
    if (!contact) return;
    const id = contact.id;
    const t = setInterval(() => heartbeat(id), 120_000);
    const leave = () => navigator.sendBeacon?.("/api/v1/call-center/release", JSON.stringify({ contactId: id }));
    window.addEventListener("pagehide", leave);
    return () => {
      clearInterval(t);
      window.removeEventListener("pagehide", leave);
    };
  }, [contact]);

  // 入力途中の自動保存（3秒毎にローカル、10秒毎にサーバー）
  useEffect(() => {
    if (!contact) return;
    const id = contact.id;
    const local = setInterval(() => {
      if (dirty.current) writeLocalDraft(id, formRef.current);
    }, 3000);
    const remote = setInterval(() => {
      if (dirty.current) saveDraft(id, formRef.current as unknown as Record<string, unknown>);
    }, 10_000);
    return () => {
      clearInterval(local);
      clearInterval(remote);
    };
  }, [contact]);

  // 未送信の結果の再送
  const flushPending = useCallback(async () => {
    const items = readPending();
    if (!items.length) return;
    const rest: SaveResultInput[] = [];
    for (const it of items) {
      try {
        const r = await saveResult(it);
        if (!r.ok && r.error !== "ALREADY_RECORDED" && r.error !== "VALIDATION_ERROR" && r.error !== "FORBIDDEN") rest.push(it);
      } catch {
        rest.push(it);
      }
    }
    writePending(rest);
    setPending(rest.length);
    if (items.length && !rest.length) {
      toast.success("未送信だった架電結果を送信しました");
      loadStats();
    }
  }, [loadStats]);

  // 通信復帰時・15秒ごとに未送信の結果を再送
  useEffect(() => {
    const on = () => flushPending();
    window.addEventListener("online", on);
    const t = setInterval(flushPending, 15_000);
    return () => {
      window.removeEventListener("online", on);
      clearInterval(t);
    };
  }, [flushPending]);

  // 通話中・結果の入力途中でページを閉じようとしたら確認する（入力の消失・保存漏れを防ぐ）
  useEffect(() => {
    const guard = (e: BeforeUnloadEvent) => {
      if (inCall || (call && !saving) || (dirty.current && formRef.current.resultCode)) {
        e.preventDefault();
      }
    };
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [inCall, call, saving]);

  // ---------- 通話操作 ----------
  const onDeviceStatus = useCallback((callLogId: string, s: DeviceStatus) => {
    setCall((c) => {
      if (!c || c.callLogId !== callLogId) return c;
      const t = Date.now();
      return {
        ...c,
        status: s,
        answeredAt: s === "in_progress" ? t : c.answeredAt,
        endedAt: ["completed", "no_answer", "busy", "canceled", "failed"].includes(s) ? t : c.endedAt,
      };
    });
    reportCallStatus(callLogId, s);
    if (s === "no_answer") setForm((f) => (f.resultCode ? f : { ...f, resultCode: "no_answer" }));
    if (s === "busy") setForm((f) => (f.resultCode ? f : { ...f, resultCode: "busy" }));
  }, []);

  const dial = useCallback(async () => {
    if (!contact || inCall || call) return;
    if (blockReason) return toast.error(BLOCK_REASON_LABEL[blockReason] ?? "発信できません");
    setCall({ callLogId: "", status: "dialing", startedAt: Date.now(), answeredAt: null, endedAt: null, displayNumber: "", isDemo, muted: false });
    const r = await startCall({ contactId: contact.id, idempotencyKey: dialKey.current, scriptId });
    if (!r.ok) {
      setCall(null);
      const msg = r.error === "NOT_CALLABLE" ? BLOCK_REASON_LABEL[r.reason ?? ""] : r.error === "DUPLICATE_DIAL" ? "通話中の発信があります。先に終話してください。" : "発信に失敗しました";
      if (r.reason) setBlockReason(r.reason);
      if (r.error === "DUPLICATE_DIAL" && r.callLogId) {
        // ブラウザ終了・通信断で終了できていない通話が残っている場合、ここから終了できる
        const stale = r.callLogId;
        toast.error("終了していない通話が残っています", {
          description: "前の通話を終了してから、もう一度発信してください。",
          action: { label: "前の通話を終了", onClick: () => endCall(stale).then((x) => (x.ok ? toast.success("前の通話を終了しました") : toast.error("終了できませんでした"))) },
          duration: 15_000,
        });
        return;
      }
      toast.error(msg ?? "発信できません");
      return;
    }
    const callLogId = r.data.callLogId;
    setCall({ callLogId, status: "ringing", startedAt: Date.now(), answeredAt: null, endedAt: null, displayNumber: r.data.displayNumber, isDemo: r.data.isDemo, muted: false });
    device.current.dial((s) => onDeviceStatus(callLogId, s));
  }, [contact, inCall, call, blockReason, isDemo, scriptId, onDeviceStatus]);

  const hangup = useCallback(() => {
    if (!call || !inCall) return;
    device.current.hangup();
  }, [call, inCall]);

  const toggleMute = useCallback(() => {
    setCall((c) => {
      if (!c) return c;
      device.current.setMuted(!c.muted);
      return { ...c, muted: !c.muted };
    });
  }, []);

  // ---------- 結果保存 ----------
  const update = (patch: Partial<FormState>) => {
    dirty.current = true;
    setForm((f) => ({ ...f, ...patch }));
  };

  const save = useCallback(async (override?: string) => {
    if (!contact || saving) return;
    if (inCall && call?.status !== "in_progress" && !override) return toast.warning("呼出中です。終話してから保存してください");
    const f = override ? { ...formRef.current, resultCode: override } : formRef.current;
    if (override) setForm(f);
    const m = masters.find((x) => x.code === f.resultCode);
    const input: SaveResultInput = {
      contactId: contact.id,
      callLogId: call?.callLogId || null,
      resultCode: f.resultCode ?? "",
      idempotencyKey: saveKey.current,
      hearing: Object.fromEntries(Object.entries(f.hearing).filter(([, v]) => v)),
      memo: f.memo || null,
      nextCallAt: fromLocalInput(f.nextCallAt),
      appointment: m?.auto_action?.type === "appointment"
        ? { scheduledAt: fromLocalInput(f.appt.at) ?? "", method: f.appt.method, meetingUrl: f.appt.url, advisorUserId: f.appt.advisor, note: f.appt.note }
        : null,
    };
    const errs = validateResult(m, input);
    if (input.appointment && !input.appointment.scheduledAt) delete input.appointment;
    setErrors(errs);
    if (Object.keys(errs).length) return;
    if (m?.code === "refused" && !window.confirm("この顧客を架電禁止リストに登録します。よろしいですか？")) return;
    if (inCall) device.current.hangup();

    setSaving(true);
    let res: Awaited<ReturnType<typeof saveResult>> | null = null;
    try {
      res = await saveResult(input);
    } catch {
      res = null; // 通信エラー
    }
    setSaving(false);
    if (!res) {
      setPending(pushPending(input));
      clearLocalDraft(contact.id);
      toast.warning("通信エラーのため結果を一時保存しました。復帰後に自動で送信します。");
    } else if (!res.ok) {
      if (res.error === "VALIDATION_ERROR") return setErrors({ [res.field === "appointment" ? "appointment" : res.field === "next_call_at" ? "nextCallAt" : "result"]: "入力内容を確認してください" });
      if (res.error === "ALREADY_RECORDED") toast.info("この通話の結果は既に登録されています");
      else return toast.error("保存できませんでした。もう一度お試しください。");
    } else {
      clearLocalDraft(contact.id);
      setBump((b) => b + 1);
      if (m?.code === "appointment") {
        const month = (stats?.monthAppointments ?? 0) + 1;
        const goal = stats?.goalAppointments ?? null;
        toast.success(goal && month === goal ? "今月のアポ目標を達成しました！" : "アポイント獲得！", {
          description: `今月 ${month} 件目${goal ? `（目標 ${goal} 件）` : ""}。担当CAへ引き継ぎました`,
          icon: <Sparkles className="size-4 text-emerald-600" />,
        });
        setStats((st) => (st ? { ...st, appointments: st.appointments + 1, monthAppointments: st.monthAppointments + 1 } : st));
      } else {
        const a = res.data.actions[0];
        toast.success(`${m?.label ?? "結果"}で保存しました`, { description: a ? `${ACTION_LABEL[a.type] ?? ""}${a.at ? `（次回 ${fmtDateTime(a.at)}）` : ""}` : undefined, duration: 2500 });
      }
      // 留守電：専用SMSを自動で送った結果（P1-SCOUT-07）
      const vm = res.data.voicemailSms;
      if (vm?.status === "sent") toast.success(vm.live ? "留守電SMSを送信しました" : "留守電SMSを送信しました（テストモード：実際には送っていません）", { icon: <MessageCircle className="size-4 text-emerald-600" /> });
      else if (vm?.status === "blocked") toast.info(`留守電SMS：${VOICEMAIL_BLOCK_LABEL[vm.reason] ?? "送っていません"}`);
      else if (vm?.status === "failed") toast.error("留守電SMSを送れませんでした（端末のアプリ・通信を確認してください）。結果は保存済みです");
    }
    // 次の顧客を最優先で表示し、キューと実績はその後に 1 回でまとめて更新する
    await loadNext(contact.id);
    startTransition(() => {
      void loadSide(tab);
    });
  }, [contact, saving, inCall, call, masters, tab, loadSide, loadNext, stats]);

  /** 不在・話し中：通話を終了扱いにし、その結果で保存して次の顧客へ（1 タップ） */
  const quickUnreachable = useCallback((code: "no_answer" | "busy") => {
    if (!contact || saving) return;
    const d = device.current;
    if (d instanceof ManualDevice) d.mark(code);
    else if (call?.status === "ringing") d.hangup();
    void save(code);
  }, [contact, saving, call, save]);

  const skip = useCallback(async () => {
    if (!contact || inCall) return;
    if (call && !window.confirm("通話の結果が未登録です。スキップしますか？（架電記録は残ります）")) return;
    await releaseContact(contact.id);
    await loadNext(contact.id);
  }, [contact, inCall, call, loadNext]);

  // ---------- キーボード ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        save();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "e") {
        e.preventDefault();
        hangup();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (contact) {
          writeLocalDraft(contact.id, formRef.current);
          saveDraft(contact.id, formRef.current as unknown as Record<string, unknown>);
          toast.success("下書きを保存しました");
        }
        return;
      }
      if (isTyping(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      // Enter：結果を選んでいれば保存して次へ（ボタンにフォーカスがある時はボタン自身の動作を優先）
      if (e.key === "Enter" && (e.target as HTMLElement | null)?.tagName !== "BUTTON" && (e.target as HTMLElement | null)?.tagName !== "A") {
        if (formRef.current.resultCode) {
          e.preventDefault();
          save();
        }
        return;
      }
      if (e.key === " ") {
        e.preventDefault();
        if (!call) dial();
        return;
      }
      if (e.key === "m" || e.key === "M") return toggleMute();
      if (e.key === "?") return setShowKeys((v) => !v);
      const m = masters.find((x) => x.shortcut_key && x.shortcut_key === e.key.toLowerCase());
      if (m) {
        dirty.current = true;
        setForm((f) => ({ ...f, resultCode: m.code }));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [save, hangup, dial, toggleMute, masters, contact, call]);

  // ---------- 表示 ----------
  const elapsed = call ? Math.max(0, Math.floor(((call.endedAt ?? now) - (call.answeredAt ?? call.startedAt)) / 1000)) : 0;
  const script = scripts.find((s) => s.id === scriptId);
  const goalPct = stats?.goalAppointments ? Math.min(100, Math.round((stats.monthAppointments / stats.goalAppointments) * 100)) : null;
  const unanswered = !!call && !inCall && (call.status === "no_answer" || call.status === "busy");
  const last = contact?.history[0];
  const groups = RESULT_GROUPS.map((g) => ({ ...g, items: masters.filter((m) => g.categories.includes(m.category)) })).filter((g) => g.items.length);
  const grouped = new Set(groups.flatMap((g) => g.items.map((m) => m.code)));
  const others = masters.filter((m) => !grouped.has(m.code));
  if (others.length) groups.push({ label: "その他", categories: [], items: others });

  return (
    <div className="flex h-full min-h-0 flex-col bg-surface" data-page="call-center">
      {/* ステータスバー：今日の自分の実績（保存のたびに更新） */}
      <div className="flex h-11 shrink-0 items-center gap-4 overflow-x-auto whitespace-nowrap border-b border-border bg-white px-4 text-xs [&>*]:shrink-0">
        <span className="hidden font-semibold text-slate-900 sm:inline">架電センター</span>
        <span className="tabular flex items-baseline gap-1 text-slate-500">今日 架電<b key={`c${bump}`} className="inline-block animate-pop text-[15px] text-slate-900">{stats?.calls ?? "—"}</b></span>
        <span className="tabular flex items-baseline gap-1 text-slate-500">接続<b className="text-[15px] text-slate-900">{stats?.connects ?? "—"}</b>
          <span className="hidden text-[11px] md:inline">{stats && stats.calls ? `（${Math.round((stats.connects / stats.calls) * 100)}%）` : ""}</span>
        </span>
        <span className="tabular flex items-baseline gap-1 text-slate-500">アポ<b key={`a${stats?.appointments ?? 0}`} className={cn("inline-block text-[15px] text-emerald-700", (stats?.appointments ?? 0) > 0 && "animate-pop")}>{stats?.appointments ?? "—"}</b></span>
        <span className="hidden items-center gap-2 lg:flex" title="今月のアポイント獲得数と目標">
          <span className="text-slate-500">今月のアポ</span>
          <span className="h-1.5 w-24 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-label="今月のアポ目標の達成率" aria-valuenow={goalPct ?? 0} aria-valuemin={0} aria-valuemax={100}>
            <span className={cn("block h-full rounded-full transition-[width] duration-500", goalPct !== null && goalPct >= 100 ? "bg-success" : "bg-accent-blue")} style={{ width: `${goalPct ?? 0}%` }} />
          </span>
          <span className="tabular text-slate-700">{stats ? `${stats.monthAppointments} / ${stats.goalAppointments ?? "目標未設定"}` : "—"}</span>
        </span>
        <span className="ml-auto flex items-center gap-2">
          {pending > 0 ? <Badge tone="amber">未送信 {pending} 件</Badge> : null}
          {!online ? (
            <Badge tone="rose"><WifiOff className="size-3" /> オフライン</Badge>
          ) : null}
          {manual ? null : <span className={cn("hidden items-center gap-1 sm:flex", mics ? "text-slate-500" : "text-amber-700")} title="マイク・ヘッドセットの検出状況">
            <Headphones className="size-3.5" /> {mics === null ? "確認中" : mics > 0 ? `マイク ${mics}台` : "マイク未検出"}
          </span>}
          {isDemo ? <Badge tone="violet" data-testid="demo-badge" title="デモ通話（実際には発信されません）">デモ通話<span className="hidden sm:inline">（実際には発信されません）</span></Badge> : manual ? <Badge tone="navy" data-testid="manual-badge" title="手持ちの電話で発信し、結果をボタンで記録します">手持ち電話で発信</Badge> : <Badge tone="navy">実通話</Badge>}
          <button type="button" onClick={() => setShowKeys((v) => !v)} className="hidden rounded p-1 text-slate-500 hover:bg-slate-100 sm:block" aria-label="ショートカット一覧" aria-expanded={showKeys}>
            <Keyboard className="size-4" />
          </button>
        </span>
      </div>

      {showKeys ? (
        <div className="border-b border-border bg-slate-50 px-4 py-2 text-xs text-slate-600">
          <b>ショートカット</b>：Space 発信 ／ 数字・英字キー 結果を選ぶ（ボタン右下の文字） ／ Enter 保存して次へ ／ Ctrl+E 終話 ／ M ミュート ／ Ctrl+S 下書き保存 ／ ? この一覧
        </div>
      ) : null}

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto lg:grid lg:grid-cols-[240px_minmax(0,1fr)_360px] lg:overflow-hidden">
        {/* 左：キュー */}
        <section aria-label="架電リスト" className="hidden min-h-0 flex-col border-r border-border bg-white lg:flex">
          <div className={cn("grid border-b border-border text-xs", tabs.length === 5 ? "grid-cols-5" : "grid-cols-4")}>
            {tabs.map((t) => (
              <button
                key={t.key}
                type="button"
                onClick={() => setTab(t.key)}
                className={cn("flex flex-col items-center py-1.5", tab === t.key ? "border-b-2 border-accent-blue font-semibold text-accent-blue" : "text-slate-500 hover:text-slate-800")}
                aria-pressed={tab === t.key}
              >
                {t.label}
                <span className="tabular text-[11px]">{tab === t.key || t.key !== "scout" ? (queue?.counts?.[t.key] ?? "—") : "—"}</span>
              </button>
            ))}
          </div>
          <ul className="min-h-0 flex-1 divide-y divide-border overflow-y-auto" data-testid="queue-list">
            {queueError ? (
              <li className="p-4 text-center text-xs text-rose-600">
                読み込みに失敗しました
                <Button size="sm" variant="outline" className="mt-2" onClick={() => loadQueue(tab)}>
                  <RefreshCw /> 再試行
                </Button>
              </li>
            ) : !queue ? (
              Array.from({ length: 8 }).map((_, i) => <li key={i} className="h-12 animate-pulse bg-slate-50" />)
            ) : queue.items.length === 0 ? (
              <li>
                <EmptyState title="対象の顧客はいません" description="リスト管理者に割り当てを依頼してください" />
              </li>
            ) : (
              queue.items.map((q) => (
                <li key={q.id}>
                  <button
                    type="button"
                    onClick={() => open(q.id)}
                    disabled={q.lockedByOther}
                    className={cn(
                      "relative flex w-full flex-col gap-0.5 px-3 py-2 text-left hover:bg-slate-50 disabled:opacity-50",
                      contact?.id === q.id && "bg-blue-50/70 before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:bg-accent-blue hover:bg-blue-50",
                    )}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="flex min-w-0 items-center gap-1.5">
                        {q.scoutRank ? <span className={cn("grid size-5 shrink-0 place-items-center rounded text-[11px] font-bold", SCOUT_RANK_TONE[q.scoutRank] ?? "bg-slate-100 text-slate-400")}>{q.scoutRank === "X" ? "外" : q.scoutRank}</span> : null}
                        <span className="truncate text-[13px] font-medium">{q.name}</span>
                      </span>
                      {q.lockedByOther ? <Badge tone="slate">対応中</Badge> : q.openCount ? <Badge tone="blue">LP{q.openCount}回</Badge> : q.source === "lp" && q.callCount === 0 ? <Badge tone="blue">新規</Badge> : null}
                    </span>
                    <span className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                      <span>{q.area ?? "—"} ・ {q.callCount}回</span>
                      {q.nextCallAt ? (
                        <span className={cn("tabular", new Date(q.nextCallAt).getTime() <= now ? "font-medium text-amber-700" : "")}>
                          <CalendarClock className="mr-0.5 inline size-3" />
                          {fmtDateTime(q.nextCallAt)}
                        </span>
                      ) : null}
                    </span>
                  </button>
                </li>
              ))
            )}
          </ul>
          <div className="border-t border-border px-3 py-2 text-xs text-slate-500">
            残り <b className="tabular text-slate-800">{queue?.counts?.total ?? "—"}</b> 件
          </div>
        </section>

        {/* 中央：顧客情報・架電操作（スマホでは 顧客 → 結果入力 → スクリプト の順に並ぶ） */}
        <section aria-label="顧客情報と架電操作" className="flex flex-col max-lg:contents lg:min-h-0 lg:overflow-y-auto">
          {loadingContact && !contact ? (
            <div className="order-1 flex flex-1 items-center justify-center py-16 text-sm text-slate-500">
              <Loader2 className="mr-2 size-4 animate-spin" /> 次の顧客を読み込んでいます
            </div>
          ) : !contact ? (
            <EmptyState
              className="order-1 flex-1"
              title={noMore ? "今かけられる顧客はいません" : "顧客が選択されていません"}
              description={noMore ? "本日の割り当て分が終わったか、再架電の予定時刻より前です。お疲れさまでした。左のリストから選んで架電することもできます。" : undefined}
              action={
                <Button variant="outline" size="sm" onClick={() => loadNext()}>
                  <RefreshCw /> 再読み込み
                </Button>
              }
            />
          ) : (
            <div className="flex flex-col gap-3 p-3 max-lg:contents md:p-4 lg:min-h-full">
              <div key={contact.id} className="order-1 animate-rise rounded-xl border border-border bg-white p-4 shadow-card max-lg:m-3 max-lg:mb-0">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-[11px] text-slate-500">{contact.kana}</p>
                    <h2 className="flex items-center gap-2 text-xl font-semibold tracking-tight" data-testid="contact-name">
                      {contact.name}
                      <Link href={`/contacts/${contact.id}`} target="_blank" className="text-slate-400 hover:text-accent-blue" aria-label="顧客詳細を別タブで開く">
                        <ExternalLink className="size-4" />
                      </Link>
                      {/* DM に反応した人などと SMS でやり取りする（P2-DM-23）。架電中の画面を残すため別タブで開く */}
                      <Link href={`/messages/${contact.id}`} target="_blank" data-testid="call-sms"
                        className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-slate-600 ring-1 ring-border hover:bg-slate-50 hover:text-accent-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                        <MessageCircle className="size-3.5" aria-hidden /> SMS
                      </Link>
                    </h2>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <ConsentBadge status={contact.consentStatus} />
                      <QueueBadge state={contact.queueState} />
                      {contact.isSuppressed ? <Badge tone="rose">架電禁止</Badge> : null}
                      {contact.jobChangeIntent ? <Badge tone="blue">{INTENT_LABEL[contact.jobChangeIntent] ?? contact.jobChangeIntent}</Badge> : null}
                      {contact.tags.map((t) => <Badge key={t}>{t}</Badge>)}
                    </div>
                  </div>
                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
                    <dt className="text-slate-500">電話</dt>
                    <dd className="tabular font-medium" data-testid="contact-phone">{call?.displayNumber || contact.phones[0]?.display || "—"}</dd>
                    <dt className="text-slate-500">エリア</dt>
                    <dd>{contact.area || "—"}</dd>
                    <dt className="text-slate-500">初回問合せ</dt>
                    <dd>{fmtDate(contact.firstInquiryAt)}</dd>
                    <dt className="text-slate-500">流入経路</dt>
                    <dd className="max-w-48 truncate">{SOURCE_LABEL[contact.source] ?? contact.source}{contact.sourceDetail ? ` / ${contact.sourceDetail}` : ""}</dd>
                    <dt className="text-slate-500">架電回数</dt>
                    <dd className="tabular">{contact.callCount} 回</dd>
                  </dl>
                </div>

                {/* 前回の架電（履歴タブを開かなくても文脈が分かるように） */}
                {last ? (
                  <button type="button" onClick={() => setCenterTab("history")} className="mt-2 flex w-full items-center gap-2 rounded-md bg-surface px-2.5 py-1.5 text-left text-xs text-slate-600 hover:bg-surface-2">
                    <History className="size-3.5 shrink-0 text-slate-400" aria-hidden />
                    <span className="shrink-0">前回</span>
                    <ResultBadge code={last.result} />
                    <span className="tabular shrink-0 text-slate-500">{fmtDateTime(last.at)}・{last.user}</span>
                    {last.memo ? <span className="min-w-0 truncate text-slate-700">「{last.memo}」</span> : null}
                  </button>
                ) : null}

                {blockReason ? (
                  <p role="alert" className="mt-3 flex items-center gap-2 rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-700">
                    <AlertTriangle className="size-4" /> {BLOCK_REASON_LABEL[blockReason] ?? "発信できません"}
                  </p>
                ) : null}

                {/* 架電操作 */}
                <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
                  {/* 手持ち電話の運用：発信ボタンの代わりに電話番号を大きく表示（2026-12-17 社長指示）。
                      番号が伏せ字の人（架電担当ロール）は、従来どおり「発信」で番号を表示する */}
                  {manual && !call && bigPhone ? (
                    blockReason ? (
                      <span className="tabular text-3xl font-bold tracking-wide text-slate-400 line-through" data-testid="big-phone">{bigPhone}</span>
                    ) : (
                      <a href={`tel:${bigPhone.replace(/[^\d+]/g, "")}`} data-testid="big-phone" title="手持ちの電話でこの番号にかけてください"
                        className="tabular inline-flex items-center gap-2 rounded-lg px-1 text-3xl font-bold tracking-wide text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-sm:text-[28px]">
                        <Phone className="size-6 text-emerald-600" aria-hidden />{bigPhone}
                      </a>
                    )
                  ) : !inCall ? (
                    <Button variant="success" size="lg" onClick={dial} disabled={!!call || !!blockReason || !online} data-testid="dial-button" className="min-w-36">
                      <Phone /> {call ? "通話終了" : "発信"} <kbd className="ml-1 hidden rounded bg-white/20 px-1 text-[10px] sm:inline">Space</kbd>
                    </Button>
                  ) : (
                    <Button variant="destructive" size="lg" onClick={hangup} data-testid="hangup-button" className="min-w-36">
                      <PhoneOff /> 終話 <kbd className="ml-1 hidden rounded bg-white/20 px-1 text-[10px] sm:inline">Ctrl+E</kbd>
                    </Button>
                  )}
                  {manual ? null : (
                    <Button variant="outline" onClick={toggleMute} disabled={!inCall} aria-pressed={call?.muted}>
                      {call?.muted ? <MicOff /> : <Mic />} {call?.muted ? "ミュート中" : "ミュート"}
                    </Button>
                  )}
                  {manual && !call && bigPhone ? null : <div className="ml-1 flex flex-col">
                    <span className={cn("tabular text-xl font-semibold", call?.status === "in_progress" && "text-emerald-700")} data-testid="call-timer">{fmtDuration(elapsed)}</span>
                    <span className="text-[11px] text-slate-500" data-testid="call-status">
                      {!call ? "待機中" : call.status === "dialing" ? "発信準備中…" : call.status === "ringing" ? "呼び出し中…" : call.status === "in_progress" ? "通話中" :
                        call.status === "no_answer" ? "応答なし" : call.status === "busy" ? "話し中" : call.status === "failed" ? "発信失敗" : "通話終了"}
                      {call?.isDemo ? "（デモ）" : ""}
                    </span>
                  </div>}
                  <Button variant="ghost" size="sm" className="ml-auto" onClick={skip} disabled={inCall || saving}>
                    <SkipForward /> スキップ
                  </Button>
                </div>
                {manual && call && (call.status === "ringing" || call.status === "in_progress") && call.displayNumber ? (
                  <ManualDialPanel
                    number={call.displayNumber}
                    status={call.status}
                    saving={saving}
                    onAnswered={() => (device.current as ManualDevice).mark("in_progress")}
                    onQuick={quickUnreachable}
                  />
                ) : null}
                {unanswered ? (
                  <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-amber-200 bg-amber-50/70 p-3" role="status">
                    <PhoneMissed className="size-4 text-amber-700" aria-hidden />
                    <span className="text-sm text-amber-900">{call?.status === "busy" ? "話し中でした" : "応答がありませんでした"}</span>
                    <Button size="sm" className="ml-auto" onClick={() => save()} disabled={saving} data-testid="quick-save-unanswered">
                      {saving ? <Loader2 className="animate-spin" /> : null}
                      {masters.find((m) => m.code === form.resultCode)?.label ?? "不在"}で保存して次へ <kbd className="ml-1 hidden rounded bg-white/20 px-1 text-[10px] sm:inline">Enter</kbd>
                    </Button>
                  </div>
                ) : null}
              </div>

              {/* スクリプト／履歴 */}
              <div className="order-3 flex flex-col rounded-xl border border-border bg-white shadow-card max-lg:m-3 lg:min-h-[220px] lg:flex-1">
                <div className="flex items-center gap-1 border-b border-border px-2" role="tablist">
                  {(["script", "history"] as const).map((k) => (
                    <button key={k} type="button" role="tab" aria-selected={centerTab === k} onClick={() => setCenterTab(k)}
                      className={cn("px-3 py-2 text-xs", centerTab === k ? "border-b-2 border-accent-blue font-semibold text-accent-blue" : "text-slate-500 hover:text-slate-800")}>
                      {k === "script" ? "トークスクリプト" : `架電履歴（${contact.history.length}）`}
                    </button>
                  ))}
                  {centerTab === "script" && scripts.length > 1 ? (
                    <Select className="ml-auto h-7 w-auto max-w-44 text-xs" value={scriptId ?? ""} onChange={(e) => setScriptId(e.target.value)} aria-label="スクリプト選択">
                      {scripts.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
                    </Select>
                  ) : null}
                </div>
                <div className="max-h-[300px] overflow-y-auto p-4 lg:max-h-none lg:min-h-0 lg:flex-1">
                  {centerTab === "script" ? (
                    script ? (
                      <div className="space-y-2 text-[13px] leading-relaxed">
                        {script.body.replaceAll("{担当者名}", props.userName).replaceAll("{顧客名}", contact.name).split("\n").map((line, i) =>
                          line.startsWith("## ") ? <h3 key={i} className="pt-1 text-xs font-semibold text-primary">{line.slice(3)}</h3>
                          : line.startsWith("- ") ? <p key={i} className="pl-3 text-slate-700">・{line.slice(2)}</p>
                          : line ? <p key={i} className="text-slate-800">{line}</p> : null,
                        )}
                      </div>
                    ) : <EmptyState title="スクリプトが登録されていません" />
                  ) : contact.history.length === 0 ? (
                    <EmptyState title="架電履歴はありません" />
                  ) : (
                    <ol className="space-y-2">
                      {contact.history.map((h, i) => (
                        <li key={i} className="flex gap-3 text-xs">
                          <span className="tabular w-24 shrink-0 text-slate-500">{fmtDateTime(h.at)}</span>
                          <span className="flex flex-col gap-0.5">
                            <span className="flex items-center gap-2"><ResultBadge code={h.result} /> <span className="text-slate-500">{h.user}</span>{h.durationSec ? <span className="tabular text-slate-400">{fmtDuration(h.durationSec)}</span> : null}</span>
                            {h.memo ? <span className="text-slate-700">{h.memo}</span> : null}
                          </span>
                        </li>
                      ))}
                    </ol>
                  )}
                </div>
              </div>
            </div>
          )}
        </section>

        {/* 右：結果入力 */}
        <section aria-label="架電結果と次回アクション" className="order-2 flex flex-col border-border bg-white max-lg:mx-3 max-lg:mt-3 max-lg:rounded-xl max-lg:border lg:min-h-0 lg:border-l">
          <div className="p-3 lg:min-h-0 lg:flex-1 lg:overflow-y-auto">
            <div role="radiogroup" aria-label="架電結果" aria-invalid={!!errors.result} className="space-y-2.5">
              {groups.map((g) => (
                <div key={g.label}>
                  <p className="mb-1 text-[11px] font-medium text-slate-500">{g.label}</p>
                  <div className="grid grid-cols-3 gap-1">
                    {g.items.map((m) => {
                      const active = form.resultCode === m.code;
                      const tone = CATEGORY_TONE[m.category] ?? "slate";
                      return (
                        <button
                          key={m.code}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          disabled={!contact}
                          onClick={() => update({ resultCode: m.code })}
                          data-result={m.code}
                          className={cn(
                            "relative min-h-9 rounded-md border px-1.5 py-1 text-left text-[11.5px] leading-tight transition-[background-color,border-color,box-shadow] disabled:opacity-40 max-lg:min-h-11",
                            active
                              ? cn("font-medium ring-1", { slate: "border-slate-500 bg-slate-100 ring-slate-500", amber: "border-amber-500 bg-amber-50 text-amber-900 ring-amber-500", blue: "border-blue-600 bg-blue-50 text-blue-800 ring-blue-600", emerald: "border-emerald-600 bg-emerald-50 text-emerald-800 ring-emerald-600", rose: "border-rose-600 bg-rose-50 text-rose-800 ring-rose-600", violet: "border-violet-600 bg-violet-50 text-violet-800 ring-violet-600", navy: "" }[tone])
                              : m.code === "appointment" ? "border-emerald-200 bg-emerald-50/40 text-emerald-900 hover:bg-emerald-50" : "border-border hover:border-border-strong hover:bg-slate-50",
                          )}
                        >
                          {m.label}
                          {m.shortcut_key ? <kbd className="absolute bottom-0.5 right-1 text-[9px] text-slate-400 max-lg:hidden">{m.shortcut_key.toUpperCase()}</kbd> : null}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
            {errors.result ? <p className="mt-1 text-xs text-rose-600" role="alert">{errors.result}</p> : null}

            {master ? (
              <div className="mt-3 animate-rise space-y-3 border-t border-border pt-3">
                {fields.appointment ? (
                  <div className="space-y-2 rounded-md bg-emerald-50/60 p-2.5">
                    <p className="text-xs font-semibold text-emerald-800">アポイント</p>
                    <Field label="日時（必須）" htmlFor="appt-at" error={errors.appointment}>
                      <Input id="appt-at" type="datetime-local" value={form.appt.at} onChange={(e) => update({ appt: { ...form.appt, at: e.target.value } })} aria-invalid={!!errors.appointment} />
                      <PresetChips presets={presets.filter((x) => x.key !== "1h")} onPick={(v) => update({ appt: { ...form.appt, at: v } })} current={form.appt.at} />
                    </Field>
                    <div className="grid grid-cols-2 gap-2">
                      <Field label="形式" htmlFor="appt-method">
                        <Select id="appt-method" value={form.appt.method} onChange={(e) => update({ appt: { ...form.appt, method: e.target.value as FormState["appt"]["method"] } })}>
                          <option value="online">オンライン</option>
                          <option value="phone">電話</option>
                          <option value="visit">対面</option>
                        </Select>
                      </Field>
                      <Field label="面談担当（CA）" htmlFor="appt-advisor">
                        <Select id="appt-advisor" value={form.appt.advisor} onChange={(e) => update({ appt: { ...form.appt, advisor: e.target.value } })}>
                          <option value="">未定（PMへ通知）</option>
                          {advisors.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                        </Select>
                      </Field>
                    </div>
                    {form.appt.method === "online" ? (
                      <Field label="面談URL" htmlFor="appt-url">
                        <Input id="appt-url" type="url" placeholder="https://" value={form.appt.url} onChange={(e) => update({ appt: { ...form.appt, url: e.target.value } })} />
                      </Field>
                    ) : null}
                  </div>
                ) : null}

                {fields.nextCallAt ? (
                  <Field label={`次回架電日時${fields.required.has("next_call_at") ? "（必須）" : "（任意・空欄なら自動設定）"}`} htmlFor="next-call" error={errors.nextCallAt}>
                    <Input id="next-call" type="datetime-local" value={form.nextCallAt} onChange={(e) => update({ nextCallAt: e.target.value })} aria-invalid={!!errors.nextCallAt} />
                    <PresetChips presets={presets} onPick={(v) => update({ nextCallAt: v })} current={form.nextCallAt} />
                  </Field>
                ) : null}

                {fields.hearing ? (
                  <div className="grid grid-cols-2 gap-2">
                    <Field label="現在の職種" htmlFor="h-job">
                      <Input id="h-job" value={form.hearing.currentJob ?? ""} onChange={(e) => update({ hearing: { ...form.hearing, currentJob: e.target.value } })} />
                    </Field>
                    <Field label="転職希望時期" htmlFor="h-timing">
                      <Select id="h-timing" value={form.hearing.desiredTiming ?? ""} onChange={(e) => update({ hearing: { ...form.hearing, desiredTiming: e.target.value } })}>
                        <option value="">未確認</option>
                        <option>すぐにでも</option>
                        <option>3ヶ月以内</option>
                        <option>半年以内</option>
                        <option>1年以内</option>
                        <option>未定</option>
                      </Select>
                    </Field>
                    <Field label="希望職種" htmlFor="h-desired">
                      <Input id="h-desired" value={form.hearing.desiredJob ?? ""} onChange={(e) => update({ hearing: { ...form.hearing, desiredJob: e.target.value } })} />
                    </Field>
                    <Field label="希望勤務地" htmlFor="h-area">
                      <Input id="h-area" value={form.hearing.desiredArea ?? ""} onChange={(e) => update({ hearing: { ...form.hearing, desiredArea: e.target.value } })} />
                    </Field>
                  </div>
                ) : null}

                {fields.memo || fields.hearing || fields.appointment ? (
                  <Field label={`メモ${fields.required.has("memo") ? "（必須）" : ""}`} htmlFor="memo" error={errors.memo}>
                    <Textarea id="memo" rows={3} value={form.memo} onChange={(e) => update({ memo: e.target.value })} aria-invalid={!!errors.memo} placeholder={master.code === "complaint" ? "クレーム内容を記録してください" : "引き継ぎ事項など"} />
                    {props.memoTemplates?.length && master.code !== "complaint" ? (
                      <div className="flex flex-wrap gap-1" aria-label="よく使うメモ">
                        {props.memoTemplates.map((t) => {
                          const used = form.memo.split(/[／\n]/).map((x) => x.trim()).includes(t);
                          return (
                            <button key={t} type="button" aria-pressed={used}
                              onClick={() => update({ memo: used ? form.memo.split("／").map((x) => x.trim()).filter((x) => x && x !== t).join("／") : form.memo.trim() ? `${form.memo.trim()}／${t}` : t })}
                              className={cn("rounded-full border px-2 py-0.5 text-[11px] transition-colors max-lg:py-1", used ? "border-accent-blue bg-blue-50 text-accent-blue" : "border-border text-slate-600 hover:bg-slate-50")}>
                              {t}
                            </button>
                          );
                        })}
                      </div>
                    ) : null}
                  </Field>
                ) : null}

                <p className="rounded bg-slate-50 px-2 py-1.5 text-[11px] text-slate-600">
                  <CheckCircle2 className="mr-1 inline size-3 text-slate-400" />
                  保存すると：{
                    { recall: "再架電キューに登録", appointment: "アポイント登録・CAへ引き継ぎ", suppress: "架電禁止リストに即時登録", close: "対応終了", invalid_phone: "電話番号を無効化して終了", consent_review: "架電不可に戻し許諾確認タスク作成", keep: "次回日時で再架電に登録" }[master.auto_action?.type ?? "keep"] ?? "記録のみ"
                  }・実績とダッシュボードに即時反映
                </p>
              </div>
            ) : (
              <p className="mt-3 text-xs text-slate-400">結果を選ぶと、必要な入力欄だけが表示されます。</p>
            )}
          </div>
          <div className="border-t border-border bg-white p-3 max-lg:sticky max-lg:bottom-0 max-lg:rounded-b-xl">
            <Button className="w-full" size="lg" onClick={() => save()} disabled={!contact || !form.resultCode || saving || (inCall && call?.status !== "in_progress")} data-testid="save-next">
              {saving ? <Loader2 className="animate-spin" /> : null}
              保存して次の顧客へ <ArrowRight /> <kbd className="ml-1 hidden rounded bg-white/20 px-1 text-[10px] sm:inline">Enter</kbd>
            </Button>
            <p className="mt-1 text-center text-[11px] text-slate-400">次の顧客を表示しても自動では発信しません</p>
          </div>
        </section>
        <div className="order-4 h-3 shrink-0 lg:hidden" aria-hidden />
      </div>
    </div>
  );
}

/** 日時の候補（ワンタップで入力） */
function PresetChips({ presets, onPick, current }: { presets: { key: string; label: string; value: string }[]; onPick: (v: string) => void; current: string }) {
  return (
    <div className="flex flex-wrap gap-1">
      {presets.map((p) => (
        <button key={p.key} type="button" onClick={() => onPick(p.value)} aria-pressed={current === p.value}
          className={cn("rounded-md border px-1.5 py-0.5 text-[11px] transition-colors max-lg:py-1", current === p.value ? "border-accent-blue bg-blue-50 text-accent-blue" : "border-border text-slate-600 hover:bg-slate-50")}>
          {p.label}
        </button>
      ))}
    </div>
  );
}

/**
 * 手持ち電話での発信：番号を大きく表示し（スマホではタップで発信）、つながった／不在／話し中を記録する。
 * 不在・話し中はその場で保存して次の顧客へ進む（1 タップ。再架電は結果マスタの規則で自動設定）。
 */
function ManualDialPanel({ number, status, saving, onAnswered, onQuick }: {
  number: string; status: string; saving: boolean; onAnswered: () => void; onQuick: (code: "no_answer" | "busy") => void;
}) {
  const tel = number.replace(/[^\d+]/g, "");
  return (
    <div className="mt-3 rounded-lg border border-accent-blue/30 bg-blue-50/60 p-3" data-testid="manual-panel">
      <p className="text-xs text-slate-600">{status === "ringing" ? "お手元の電話でこの番号にかけてください（スマホは番号をタップ）" : "通話中です。終わったら結果を選んで保存してください"}</p>
      <div className="mt-1 flex flex-wrap items-center gap-3">
        <a href={`tel:${tel}`} className="tabular text-2xl font-semibold tracking-wide text-accent-blue underline-offset-4 hover:underline max-sm:text-[26px]" data-testid="manual-number">{number}</a>
        <Button size="sm" variant="outline" onClick={() => navigator.clipboard?.writeText(tel).then(() => toast.success("番号をコピーしました"), () => toast.error("コピーできませんでした"))}>
          <Copy /> コピー
        </Button>
      </div>
      {status === "ringing" ? (
        <div className="mt-2 grid grid-cols-3 gap-2 sm:flex sm:flex-wrap">
          <Button variant="success" onClick={onAnswered} data-testid="manual-answered" className="max-sm:h-11"><PhoneCall /> つながった</Button>
          <Button variant="outline" onClick={() => onQuick("no_answer")} disabled={saving} data-testid="manual-no-answer" className="max-sm:h-11" title="不在として保存し、次の顧客へ進みます">
            <PhoneMissed /> 不在<span className="hidden sm:inline">で次へ</span>
          </Button>
          <Button variant="outline" onClick={() => onQuick("busy")} disabled={saving} data-testid="manual-busy" className="max-sm:h-11" title="話し中として保存し、次の顧客へ進みます">
            <PhoneOff /> 話し中<span className="hidden sm:inline">で次へ</span>
          </Button>
        </div>
      ) : null}
    </div>
  );
}
