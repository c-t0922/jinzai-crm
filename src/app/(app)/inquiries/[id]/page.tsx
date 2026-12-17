import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/server/auth/session";
import { createSupabaseServer } from "@/lib/supabase/server";
import { PageBody, PageHeader } from "@/components/layout/page";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ErrorState } from "@/components/states";
import { fmtDateTime } from "@/lib/format";
import { EMPLOYMENT_TYPES } from "@/lib/import/normalize";
import {
  CHANNEL_BASIS_LABEL,
  CONTACT_METHOD_LABEL,
  INCOME_BAND_LABEL,
  INQUIRY_STATUS_LABEL,
  type InquiryStatus,
} from "@/lib/web-inquiry";
import { STATUS_TONE } from "@/features/inquiries/inquiry-list";
import { InquiryActions } from "@/features/inquiries/inquiry-actions";

export const metadata: Metadata = { title: "問い合わせの詳細" };
export const dynamic = "force-dynamic";

type Utm = { source?: string | null; medium?: string | null; campaign?: string | null; content?: string | null; term?: string | null } | null;
type Inquiry = {
  id: string; event_id: string; contact_id: string | null; is_test: boolean; source_site: string; external_customer_id: string | null; form_type: string;
  submitted_at: string; received_at: string; age: number | null; current_job: string | null; employment_type: keyof typeof EMPLOYMENT_TYPES | null;
  current_income_band: keyof typeof INCOME_BAND_LABEL | null; desired_income_band: keyof typeof INCOME_BAND_LABEL | null; consultation: string | null;
  preferred_contact_method: keyof typeof CONTACT_METHOD_LABEL | null; preferred_contact_time: string | null;
  preferred_meeting_slots: { start: string; end?: string | null }[]; preferred_meeting_note: string | null;
  privacy_agreed: boolean; contact_agreed: boolean | null; privacy_policy_version: string | null; consent_text_version: string | null; agreed_at: string | null;
  first_channel: string; first_channel_basis: keyof typeof CHANNEL_BASIS_LABEL; first_touch_at: string | null; first_landing_url: string | null; first_referrer_url: string | null; first_utm: Utm;
  last_channel: string; last_channel_basis: keyof typeof CHANNEL_BASIS_LABEL; last_touch_at: string | null; last_landing_url: string | null; last_referrer_url: string | null; last_utm: Utm;
  self_reported_channel: string | null; inquiry_page_url: string | null; article_id: string | null; article_title: string | null;
  diagnosis: { id?: string | null; resultCode?: string | null; resultLabel?: string | null; summary?: string | null } | null;
  status: InquiryStatus; assignee_user_id: string | null; first_response_at: string | null; note: string | null;
};

const NA = <span className="text-slate-400">未取得</span>;
const v = (x: React.ReactNode | null | undefined) => (x === null || x === undefined || x === "" ? NA : x);

function Rows({ items }: { items: [string, React.ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[8.5rem_1fr] gap-x-3 gap-y-1.5 text-sm">
      {items.map(([k, val]) => (
        <div key={k} className="contents">
          <dt className="text-xs text-slate-500">{k}</dt>
          <dd className="min-w-0 break-words">{val}</dd>
        </div>
      ))}
    </dl>
  );
}

function utmText(u: Utm) {
  if (!u) return null;
  const parts = (["source", "medium", "campaign", "content", "term"] as const).filter((k) => u[k]).map((k) => `${k}=${u[k]}`);
  return parts.length ? parts.join(" / ") : null;
}

export default async function InquiryDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireUser("inquiries.view");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.from("web_inquiries").select("*").eq("id", id).maybeSingle();
  if (error) return <PageBody><ErrorState title="読み込めませんでした" description="時間をおいて再読み込みしてください" /></PageBody>;
  if (!data) notFound();
  const w = data as Inquiry;
  const manager = me.roles.some((r) => r === "admin" || r === "pm");
  const [ch, contact, users, appts] = await Promise.all([
    supabase.from("inquiry_channels").select("code,label"),
    w.contact_id ? supabase.from("contacts").select("full_name,last_name_kana,first_name_kana,area_pref,area_city,consent_status").eq("id", w.contact_id).maybeSingle() : Promise.resolve({ data: null }),
    manager ? supabase.from("users").select("id,name").eq("status", "active").order("name") : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    w.contact_id ? supabase.from("appointments").select("id,scheduled_at,status").eq("contact_id", w.contact_id).order("scheduled_at", { ascending: false }).limit(5) : Promise.resolve({ data: [] }),
  ]);
  const label = (c: string | null) => (c ? (ch.data ?? []).find((x) => x.code === c)?.label ?? c : null);
  const c = contact.data as { full_name: string; last_name_kana: string | null; first_name_kana: string | null; area_pref: string | null; area_city: string | null; consent_status: string } | null;
  const assigneeName = (users.data ?? []).find((u) => u.id === w.assignee_user_id)?.name ?? (w.assignee_user_id === me.id ? me.name : w.assignee_user_id ? "（担当あり）" : null);

  return (
    <>
      <PageHeader
        title={c?.full_name ? `${c.full_name} 様の問い合わせ` : w.is_test ? "テスト送信の問い合わせ" : "問い合わせの詳細"}
        description={`${fmtDateTime(w.received_at, { withYear: true })} 受信 ・ ${w.source_site}`}
        actions={<Link href="/inquiries" className="text-sm text-accent-blue hover:underline">一覧に戻る</Link>}
      />
      <PageBody className="grid gap-4 lg:grid-cols-[1fr_22rem]">
        <div className="space-y-4">
          {w.is_test ? <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">テスト用の API キーで届いた問い合わせです。顧客は作られず、通知・KPI にも含めません。</p> : null}
          <Card>
            <CardHeader><CardTitle>ご本人が入力した内容</CardTitle></CardHeader>
            <CardContent>
              <Rows items={[
                ["氏名", v(c?.full_name)],
                ["フリガナ", v([c?.last_name_kana, c?.first_name_kana].filter(Boolean).join(" ") || null)],
                ["電話・メール", w.contact_id ? <Link href={`/contacts/${w.contact_id}`} className="text-accent-blue hover:underline">顧客詳細で確認</Link> : NA],
                ["年齢", v(w.age != null ? `${w.age}歳` : null)],
                ["居住エリア", v([c?.area_pref, c?.area_city].filter(Boolean).join(" ") || null)],
                ["現在の職種", v(w.current_job)],
                ["雇用形態", v(w.employment_type ? EMPLOYMENT_TYPES[w.employment_type] : null)],
                ["現在の年収", v(w.current_income_band ? INCOME_BAND_LABEL[w.current_income_band] : null)],
                ["希望年収", v(w.desired_income_band ? INCOME_BAND_LABEL[w.desired_income_band] : null)],
                ["相談内容", v(w.consultation ? <span className="whitespace-pre-wrap">{w.consultation}</span> : null)],
                ["希望の連絡手段", v(w.preferred_contact_method ? <strong>{CONTACT_METHOD_LABEL[w.preferred_contact_method]}</strong> : null)],
                ["連絡の希望時間帯", v(w.preferred_contact_time)],
                ["面談の希望日時", w.preferred_meeting_slots.length ? (
                  <ul className="space-y-0.5">{w.preferred_meeting_slots.map((s, i) => <li key={i} className="tabular">{fmtDateTime(s.start, { withYear: true })}{s.end ? ` 〜 ${fmtDateTime(s.end)}` : ""}</li>)}</ul>
                ) : NA],
                ["面談の希望（メモ）", v(w.preferred_meeting_note)],
              ]} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>同意</CardTitle></CardHeader>
            <CardContent>
              <Rows items={[
                ["個人情報の取扱い", w.privacy_agreed ? <Badge tone="emerald">同意あり</Badge> : <Badge tone="rose">同意なし</Badge>],
                ["連絡への同意", w.contact_agreed === true ? <Badge tone="emerald">同意あり</Badge> : w.contact_agreed === false ? <Badge tone="rose">同意なし（連絡しない）</Badge> : <Badge tone="amber">未回答（架電不可のまま）</Badge>],
                ["同意日時", v(w.agreed_at ? fmtDateTime(w.agreed_at, { withYear: true }) : null)],
                ["規約・文言の版", v([w.privacy_policy_version, w.consent_text_version].filter(Boolean).join(" / ") || null)],
              ]} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader><CardTitle>流入（マーケティング情報）</CardTitle></CardHeader>
            <CardContent>
              <Rows items={[
                ["初回流入元", <span key="f">{label(w.first_channel)}<span className="ml-1 text-xs text-slate-500">（根拠：{CHANNEL_BASIS_LABEL[w.first_channel_basis]}）</span></span>],
                ["初回流入日時", v(w.first_touch_at ? fmtDateTime(w.first_touch_at, { withYear: true }) : null)],
                ["初回のLP", v(w.first_landing_url)],
                ["初回の参照元URL", v(w.first_referrer_url)],
                ["初回のUTM", v(utmText(w.first_utm))],
                ["最終流入元", <span key="l">{label(w.last_channel)}<span className="ml-1 text-xs text-slate-500">（根拠：{CHANNEL_BASIS_LABEL[w.last_channel_basis]}）</span></span>],
                ["最終流入日時", v(w.last_touch_at ? fmtDateTime(w.last_touch_at, { withYear: true }) : null)],
                ["最終のLP", v(w.last_landing_url)],
                ["最終の参照元URL", v(w.last_referrer_url)],
                ["最終のUTM", v(utmText(w.last_utm))],
                ["本人申告の経路", v(label(w.self_reported_channel))],
                ["問い合わせページ", v(w.inquiry_page_url)],
                ["記事", v(w.article_title || w.article_id ? `${w.article_title ?? ""}${w.article_id ? `（ID: ${w.article_id}）` : ""}` : null)],
                ["診断結果", v(w.diagnosis ? [w.diagnosis.resultLabel ?? w.diagnosis.resultCode, w.diagnosis.summary].filter(Boolean).join(" ： ") || null : null)],
                ["送信元の顧客ID", v(w.external_customer_id)],
                ["受付番号（eventId）", <code key="e" className="text-xs">{w.event_id}</code>],
              ]} />
            </CardContent>
          </Card>
        </div>
        <div className="space-y-4">
          <Card>
            <CardHeader className="flex-row items-center justify-between"><CardTitle>対応</CardTitle><Badge tone={STATUS_TONE[w.status]}>{INQUIRY_STATUS_LABEL[w.status]}</Badge></CardHeader>
            <CardContent className="space-y-3">
              <Rows items={[
                ["担当者", v(assigneeName)],
                ["初回対応", v(w.first_response_at ? fmtDateTime(w.first_response_at, { withYear: true }) : null)],
              ]} />
              {!w.is_test ? (
                <InquiryActions id={w.id} status={w.status} assigneeId={w.assignee_user_id} responded={!!w.first_response_at} note={w.note ?? ""}
                  meId={me.id} users={manager ? (users.data ?? []) : null} contactId={w.contact_id} callable={c?.consent_status === "granted"} />
              ) : null}
            </CardContent>
          </Card>
          {w.contact_id ? (
            <Card>
              <CardHeader><CardTitle>面談</CardTitle></CardHeader>
              <CardContent className="text-sm">
                {(appts.data ?? []).length ? (
                  <ul className="space-y-1">{(appts.data as { id: string; scheduled_at: string; status: string }[]).map((a) => (
                    <li key={a.id}><Link href={`/appointments/${a.id}`} className="tabular hover:text-accent-blue">{fmtDateTime(a.scheduled_at, { withYear: true })}</Link> <Badge tone={a.status === "done" ? "emerald" : a.status === "canceled" ? "slate" : "blue"}>{a.status === "done" ? "実施" : a.status === "canceled" ? "取消" : a.status === "no_show" ? "不参加" : "予約"}</Badge></li>
                  ))}</ul>
                ) : <p className="text-slate-500">面談の予約はまだありません。架電センターで結果「アポイント獲得」を記録すると、ここに出ます。</p>}
              </CardContent>
            </Card>
          ) : null}
        </div>
      </PageBody>
    </>
  );
}
