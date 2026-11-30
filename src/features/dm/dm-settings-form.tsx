"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { saveDmSettings, type DmSettings } from "@/server/domain/dm/actions";

/** 送信者情報（特定電子メール法の表示事項）と送信上限 */
export function DmSettingsForm({ initial }: { initial: DmSettings }) {
  const router = useRouter();
  const [v, setV] = useState<DmSettings>(initial);
  const [pending, start] = useTransition();
  const set = <K extends keyof DmSettings>(k: K, val: DmSettings[K]) => setV((p) => ({ ...p, [k]: val }));
  return (
    <form className="space-y-3" onSubmit={(e) => {
      e.preventDefault();
      start(async () => {
        const r = await saveDmSettings(v);
        if (!r.ok) return void toast.error(r.error);
        toast.success("送信者情報を保存しました");
        router.refresh();
      });
    }}>
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <Field label="送信者名（会社名・サービス名）" htmlFor="dm-name"><Input id="dm-name" required maxLength={80} value={v.sender_name} onChange={(e) => set("sender_name", e.target.value)} placeholder="例：株式会社〇〇 人材紹介事業部" /></Field>
        <Field label="送信元メールアドレス（メールで送る場合）" htmlFor="dm-email" hint="Brevo で「送信者」として確認済みのアドレス。SMS だけなら空欄で可"><Input id="dm-email" type="email" maxLength={200} value={v.sender_email} onChange={(e) => set("sender_email", e.target.value)} /></Field>
        <Field label="住所（法律で表示が必要）" htmlFor="dm-addr"><Input id="dm-addr" required minLength={5} maxLength={200} value={v.sender_address} onChange={(e) => set("sender_address", e.target.value)} /></Field>
        <Field label="問い合わせ先（電話番号またはメール）" htmlFor="dm-contact"><Input id="dm-contact" required minLength={5} maxLength={200} value={v.sender_contact} onChange={(e) => set("sender_contact", e.target.value)} /></Field>
        <Field label="メール：1日の送信上限（通）" htmlFor="dm-limit" hint="Brevo 無料プランは 1 日 300 通まで"><Input id="dm-limit" type="number" min={1} max={5000} value={v.daily_limit} onChange={(e) => set("daily_limit", Number(e.target.value))} /></Field>
        <Field label="SMS：1台あたりの1日の上限（通）" htmlFor="dm-sms-limit" hint="社長の方針：Android 2台で各100通"><Input id="dm-sms-limit" type="number" min={1} max={500} value={v.sms_daily_limit_per_device} onChange={(e) => set("sms_daily_limit_per_device", Number(e.target.value))} /></Field>
        <Field label="SMS：送信の間隔（秒）" htmlFor="dm-sms-interval" hint="短すぎるとキャリアに迷惑SMSと判定されやすくなります"><Input id="dm-sms-interval" type="number" min={5} max={600} value={v.sms_interval_seconds} onChange={(e) => set("sms_interval_seconds", Number(e.target.value))} /></Field>
        <Field label="同じ人に再送しない期間（日）" htmlFor="dm-interval"><Input id="dm-interval" type="number" min={0} max={365} value={v.resend_interval_days} onChange={(e) => set("resend_interval_days", Number(e.target.value))} /></Field>
      </div>
      <div className="flex justify-end"><Button type="submit" disabled={pending}>保存</Button></div>
    </form>
  );
}
