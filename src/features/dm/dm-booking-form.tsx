"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { DmBooking } from "@/lib/dm-booking";
import { saveDmBooking } from "@/server/domain/dm/actions";

const WD = ["月", "火", "水", "木", "金", "土", "日"];

/** 専用ページのカレンダーで受け付ける枠（曜日・時間・1 枠の人数・有効期限） */
export function DmBookingForm({ initial }: { initial: DmBooking }) {
  const router = useRouter();
  const [v, setV] = useState<DmBooking>(initial);
  const [pending, start] = useTransition();
  const set = <K extends keyof DmBooking>(k: K, val: DmBooking[K]) => setV((p) => ({ ...p, [k]: val }));
  const num = (k: keyof Omit<DmBooking, "weekdays" | "slot_minutes">, label: string, min: number, max: number, hint?: string) => (
    <Field label={label} htmlFor={`bk-${k}`} hint={hint}>
      <Input id={`bk-${k}`} type="number" min={min} max={max} value={v[k]} onChange={(e) => set(k, Number(e.target.value))} />
    </Field>
  );
  return (
    <form className="space-y-3" onSubmit={(e) => {
      e.preventDefault();
      start(async () => {
        const r = await saveDmBooking(v);
        if (!r.ok) return void toast.error(r.error);
        toast.success("予約カレンダーの設定を保存しました");
        router.refresh();
      });
    }}>
      <div>
        <p className="mb-1.5 text-sm font-medium">受け付ける曜日</p>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="受け付ける曜日">
          {WD.map((w, i) => {
            const d = i + 1;
            const on = v.weekdays.includes(d);
            return (
              <button key={w} type="button" aria-pressed={on} onClick={() => set("weekdays", on ? v.weekdays.filter((x) => x !== d) : [...v.weekdays, d].sort())}
                className={cn("size-9 rounded-md border text-sm", on ? "border-primary bg-primary text-white" : "border-border bg-white text-slate-600 hover:bg-slate-50")}>{w}</button>
            );
          })}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {num("start_hour", "受付開始（時）", 0, 23)}
        {num("end_hour", "受付終了（時）", 1, 24, "この時刻までに終わる枠")}
        <Field label="1枠の長さ" htmlFor="bk-slot">
          <Select id="bk-slot" value={v.slot_minutes} onChange={(e) => set("slot_minutes", Number(e.target.value) as DmBooking["slot_minutes"])}>
            {[15, 30, 60, 90, 120].map((m) => <option key={m} value={m}>{m}分</option>)}
          </Select>
        </Field>
        {num("capacity", "1枠に受ける人数", 1, 50, "架電担当の人数が目安")}
        {num("days_ahead", "何日先まで", 1, 60)}
        {num("lead_hours", "何時間後の枠から", 0, 72, "直前の予約を防ぐ")}
        {num("valid_days", "ご案内の有効期限（日）", 0, 365, "送信日から。0 で期限なし")}
      </div>
      <div className="flex justify-end"><Button type="submit" disabled={pending || v.weekdays.length === 0 || v.end_hour <= v.start_hour}>受付枠を保存</Button></div>
    </form>
  );
}
