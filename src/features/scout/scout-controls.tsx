"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CircleSlash, FastForward, Pause, Play, Power, Send } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";
import { Dialog, DialogClose, DialogContent, DialogTrigger } from "@/components/ui/dialog";
import { fastForwardScout, sendScoutTest, setScoutFlag } from "@/server/domain/scout/actions";
import { RUN_ISSUE_LABEL } from "@/lib/scout";
import type { TemplateOpt } from "./scout-settings-form";

type Flags = { enabled: boolean; paused: boolean; emergencyStop: boolean };

/**
 * 自動配信の ON/OFF・一時停止・緊急停止（指示書 22 章）。
 * 止める側（一時停止・緊急停止）は PM も押せる。動かす側（ON・再開・緊急停止の解除）はシステム管理者だけ（サーバーと DB でも確認）。
 */
export function ScoutControls({ flags, isAdmin, live }: { flags: Flags; isAdmin: boolean; live: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const set = (flag: "enabled" | "paused" | "emergency_stop", value: boolean, done: string) => start(async () => {
    const r = await setScoutFlag(flag, value);
    if (!r.ok) return void toast.error(r.error);
    toast.success(done);
    router.refresh();
  });
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="scout-controls">
      {flags.enabled ? (
        isAdmin ? <Button variant="outline" disabled={pending} onClick={() => set("enabled", false, "自動配信をオフにしました")}><Power />自動配信をオフにする</Button> : null
      ) : (
        isAdmin ? (
          <Dialog>
            <DialogTrigger asChild><Button disabled={pending || flags.emergencyStop} data-testid="scout-enable"><Power />自動配信をオンにする</Button></DialogTrigger>
            <DialogContent title="自動配信をオンにしますか？" description={live ? "設定した曜日・時刻に、抽出したお客様へ実際に SMS が送られます。" : "テストモードです（SMS の端末が未設定のため、実際には送りません）。"}>
              <div className="flex justify-end gap-2">
                <DialogClose asChild><Button variant="ghost">やめる</Button></DialogClose>
                <DialogClose asChild><Button onClick={() => set("enabled", true, "自動配信をオンにしました")}>オンにする</Button></DialogClose>
              </div>
            </DialogContent>
          </Dialog>
        ) : null
      )}
      {flags.enabled && !flags.emergencyStop ? (
        flags.paused
          ? (isAdmin ? <Button variant="outline" disabled={pending} onClick={() => set("paused", false, "配信を再開しました")}><Play />再開</Button> : null)
          : <Button variant="outline" disabled={pending} onClick={() => set("paused", true, "配信を一時停止しました")} data-testid="scout-pause"><Pause />一時停止</Button>
      ) : null}
      {flags.emergencyStop ? (
        isAdmin ? <Button variant="outline" disabled={pending} onClick={() => set("emergency_stop", false, "緊急停止を解除しました")}>緊急停止を解除</Button> : null
      ) : (
        <Dialog>
          <DialogTrigger asChild><Button variant="destructive" disabled={pending} data-testid="scout-emergency"><CircleSlash />緊急停止</Button></DialogTrigger>
          <DialogContent title="すべての自動送信を止めますか？" description="朝の自動配信・留守電SMS・DM の一斉配信をすぐに止めます。解除はシステム管理者だけができます。">
            <div className="flex justify-end gap-2">
              <DialogClose asChild><Button variant="ghost">やめる</Button></DialogClose>
              <DialogClose asChild><Button variant="destructive" onClick={() => set("emergency_stop", true, "緊急停止しました")}>緊急停止する</Button></DialogClose>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}

/** 選んだ文面を自分の携帯に 1 通だけ送って確かめる（お客様には送らない） */
export function ScoutTestSend({ templates }: { templates: TemplateOpt[] }) {
  const [pending, start] = useTransition();
  const [tpl, setTpl] = useState(templates[0]?.id ?? "");
  const [to, setTo] = useState("");
  const [lastName, setLastName] = useState("");
  const [sent, setSent] = useState<string | null>(null);
  const body = templates.find((t) => t.id === tpl)?.body ?? "";
  const send = () => start(async () => {
    const r = await sendScoutTest({ body, to, lastName });
    if (!r.ok) return void toast.error(r.error);
    setSent(r.data.text);
    toast.success(r.data.live ? "テスト送信しました（届くまで少しかかることがあります）" : "テストモードのため実際には送っていません（下が送る文面です）");
  });
  return (
    <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); send(); }} data-testid="scout-test-send">
      <div className="grid gap-3">
        <Field label="文面" htmlFor="ts-tpl">
          <Select id="ts-tpl" value={tpl} onChange={(e) => setTpl(e.target.value)}>
            {templates.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </Select>
        </Field>
        <Field label="送り先（自分の携帯）" htmlFor="ts-to"><Input id="ts-to" inputMode="tel" autoComplete="off" placeholder="090-0000-0000" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
        <Field label="{姓} に入れる名前" htmlFor="ts-ln"><Input id="ts-ln" placeholder="テスト" maxLength={20} value={lastName} onChange={(e) => setLastName(e.target.value)} /></Field>
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <span className="text-xs text-slate-500">文頭に【テスト】が付き、リンクを開いても記録されません</span>
        <Button type="submit" variant="outline" disabled={pending || !tpl || !to.trim() || !lastName.trim()}><Send />テスト送信</Button>
      </div>
      {sent ? <pre className="whitespace-pre-wrap rounded-md bg-slate-50 p-2 font-sans text-xs text-slate-700">{sent}</pre> : null}
    </form>
  );
}

/** テストモード専用：配信時間を待たずに、自動配信の 1 分ごとの処理を「開始から○分後」として動かす */
export function ScoutFastForward({ windowMinutes }: { windowMinutes: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [log, setLog] = useState<string[]>([]);
  const run = (min: number) => start(async () => {
    const r = await fastForwardScout(min);
    if (!r.ok) return void toast.error(r.error);
    const d = r.data;
    const line = d.action === "sent" ? `開始${min}分後：${d.sent ?? 0}件 送信（テスト）${d.failed ? `・失敗 ${d.failed}` : ""}`
      : d.action === "prepared" ? `開始${min}分前：対象者を確定しました`
      : d.action === "finished" ? "終了時刻を過ぎたので配信を締めました"
      : d.action === "disabled" ? "自動配信がオフです（上のボタンでオンにしてください）"
      : d.action === "not_today" ? "今日は配信しない日です（曜日・予約配信の設定）"
      : d.action === "waiting" && !d.reason ? `開始${min}分後：送る人がいません（送り終わり）`
      : `開始${min}分後：${d.reason ? (RUN_ISSUE_LABEL[d.reason] ?? d.reason) : "待機"}`;
    setLog((l) => [line, ...l].slice(0, 8));
    router.refresh();
  });
  return (
    <div className="space-y-2" data-testid="scout-fast-forward">
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" variant="outline" disabled={pending} onClick={() => run(-10)}><FastForward />開始10分前（対象者を確定）</Button>
        {[0, 0.25, 0.5, 0.75, 1].map((f) => { const m = Math.min(windowMinutes - 1, Math.round(windowMinutes * f)); return <Button key={f} size="sm" variant="outline" disabled={pending} onClick={() => run(m)}>開始{m}分後</Button>; })}
        <Button size="sm" variant="outline" disabled={pending} onClick={() => run(windowMinutes + 1)}>終了後（締める）</Button>
      </div>
      {log.length ? <ul className="space-y-0.5 text-xs text-slate-600">{log.map((l, i) => <li key={i}>{l}</li>)}</ul> : null}
    </div>
  );
}
