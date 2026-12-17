import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { requireUser } from "@/server/auth/session";
import { createSupabaseServer } from "@/lib/supabase/server";
import { PageBody, PageHeader } from "@/components/layout/page";
import { Badge } from "@/components/ui/badge";
import { Table, TBody, TD, TH, THead, TR } from "@/components/ui/table";
import { fmtDateTime } from "@/lib/format";
import { ApiKeyActions, InboxActions, RoutingForm } from "@/features/inquiries/lp-admin";

export const metadata: Metadata = { title: "Web問い合わせ連携" };
export const dynamic = "force-dynamic";

type KeyRow = { id: string; label: string; environment: "test" | "live"; key_prefix: string; created_at: string; revoked_at: string | null; last_used_at: string | null };
type InboxRow = { id: string; event_id: string; status: "accepted" | "failed" | "invalid"; is_test: boolean; error_code: string | null; errors: { path: string; message: string }[] | null; attempts: number; received_at: string };

/** P4-01 HP・LP・記事メディア（Codex 側）からの問い合わせ受信の設定。仕様は shared/API_CONTRACT.md */
export default async function LpAdminPage() {
  await requireUser("admin.integrations");
  const supabase = await createSupabaseServer();
  const [keys, inbox, rule, users] = await Promise.all([
    supabase.from("inquiry_api_keys").select("id,label,environment,key_prefix,created_at,revoked_at,last_used_at").order("created_at", { ascending: false }),
    supabase.from("web_inquiry_inbox").select("id,event_id,status,is_test,error_code,errors,attempts,received_at").in("status", ["accepted", "failed", "invalid"]).order("received_at", { ascending: false }).limit(50),
    supabase.from("call_rules").select("value").eq("key", "web_inquiry_routing").maybeSingle(),
    supabase.from("users").select("id,name").eq("status", "active").order("name"),
  ]);
  const h = await headers();
  const endpoint = `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}/api/webhooks/inquiries`;
  const routing = (rule.data?.value ?? {}) as { assignee_user_ids?: string[]; sla_minutes?: number };
  const keyRows = (keys.data ?? []) as KeyRow[];
  const inboxRows = (inbox.data ?? []) as InboxRow[];
  return (
    <>
      <PageHeader
        title="Web問い合わせ連携"
        description="HP・LP・記事メディア（Codex 側で制作）から届く問い合わせを CRM で受け取るための設定です。"
      />
      <PageBody className="max-w-5xl space-y-6">
        <section className="space-y-2 rounded-xl border border-border bg-white p-5 shadow-card">
          <h2 className="text-sm font-semibold">受信 API</h2>
          <dl className="grid grid-cols-[8rem_1fr] gap-x-3 gap-y-1 text-sm">
            <dt className="text-xs text-slate-500">エンドポイント</dt><dd><code className="break-all rounded bg-slate-100 px-1.5 py-0.5 text-xs">POST {endpoint}</code></dd>
            <dt className="text-xs text-slate-500">認証</dt><dd className="text-xs">Authorization: Bearer &lt;API キー&gt;（送信元のサーバーから。ブラウザ・HTML に鍵を置かない）</dd>
            <dt className="text-xs text-slate-500">仕様書</dt><dd className="text-xs">リポジトリの <code>shared/API_CONTRACT.md</code>（Codex に共有する仕様。サンプルコード付き）</dd>
          </dl>
        </section>

        <section className="space-y-3 rounded-xl border border-border bg-white p-5 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold">API キー</h2>
              <p className="text-xs text-slate-500">本番用（live）とテスト用（test）を分けて発行します。テスト用で届いた問い合わせは顧客を作らず、通知・KPI にも含めません。キーは発行時に 1 回だけ表示されます。</p>
            </div>
            <ApiKeyActions />
          </div>
          {keys.error ? <p role="alert" className="text-sm text-rose-700">読み込めませんでした</p> : !keyRows.length ? (
            <p className="rounded-md bg-slate-50 p-3 text-sm text-slate-600">まだキーがありません。まず「テスト用」を発行して Codex 側の接続確認に使ってください。</p>
          ) : (
            <Table>
              <THead><tr><TH>名前</TH><TH>種類</TH><TH>先頭</TH><TH>発行</TH><TH>最後に使われた日時</TH><TH>状態</TH><TH /></tr></THead>
              <TBody>
                {keyRows.map((k) => (
                  <TR key={k.id}>
                    <TD className="font-medium">{k.label}</TD>
                    <TD>{k.environment === "live" ? <Badge tone="navy">本番</Badge> : <Badge tone="amber">テスト</Badge>}</TD>
                    <TD><code className="text-xs">{k.key_prefix}…</code></TD>
                    <TD className="text-xs tabular">{fmtDateTime(k.created_at, { withYear: true })}</TD>
                    <TD className="text-xs tabular">{fmtDateTime(k.last_used_at, { withYear: true })}</TD>
                    <TD>{k.revoked_at ? <Badge tone="slate">停止 {fmtDateTime(k.revoked_at)}</Badge> : <Badge tone="emerald">有効</Badge>}</TD>
                    <TD className="text-right">{!k.revoked_at ? <ApiKeyActions revokeId={k.id} label={k.label} /> : null}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </section>

        <section className="space-y-3 rounded-xl border border-border bg-white p-5 shadow-card">
          <div>
            <h2 className="text-sm font-semibold">受け付けたが処理できなかった問い合わせ</h2>
            <p className="text-xs text-slate-500">
              処理に失敗したもの（failed）は受付箱に残っています。原因を直してから「再処理」してください。形式エラー（invalid）は送信側で直して同じ eventId で再送してもらうと自動で取り込まれます。
              ここが空なら、届いた問い合わせはすべて取り込めています。
            </p>
          </div>
          {inbox.error ? <p role="alert" className="text-sm text-rose-700">読み込めませんでした</p> : !inboxRows.length ? (
            <p className="rounded-md bg-emerald-50 p-3 text-sm text-emerald-800" data-testid="inbox-empty">未処理の問い合わせはありません。</p>
          ) : (
            <Table>
              <THead><tr><TH>受信</TH><TH>eventId</TH><TH>状態</TH><TH>原因</TH><TH>試行</TH><TH /></tr></THead>
              <TBody>
                {inboxRows.map((b) => (
                  <TR key={b.id} data-testid="inbox-row">
                    <TD className="text-xs tabular">{fmtDateTime(b.received_at, { withYear: true })}{b.is_test ? <Badge tone="amber" className="ml-1">テスト</Badge> : null}</TD>
                    <TD><code className="text-xs">{b.event_id}</code></TD>
                    <TD>{b.status === "invalid" ? <Badge tone="amber">形式エラー</Badge> : b.status === "failed" ? <Badge tone="rose">処理失敗</Badge> : <Badge tone="blue">処理待ち</Badge>}</TD>
                    <TD className="max-w-72 text-xs">{b.errors?.length ? b.errors.slice(0, 3).map((e) => `${e.path}：${e.message}`).join("／") : b.error_code ?? "—"}</TD>
                    <TD className="text-xs tabular">{b.attempts}</TD>
                    <TD className="text-right"><InboxActions id={b.id} canRetry={b.status === "failed"} /></TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          )}
        </section>

        <section className="space-y-3 rounded-xl border border-border bg-white p-5 shadow-card">
          <div>
            <h2 className="text-sm font-semibold">担当の割り当てと通知</h2>
            <p className="text-xs text-slate-500">
              選んだ人に順番に割り当てます（誰も選ばなければ担当なし）。新しい問い合わせは、担当者と管理者・PM のベル（通知）に届き、
              「<Link href="/inquiries" className="text-accent-blue hover:underline">新規反響</Link>」画面を開いていれば PC にも通知します。
            </p>
          </div>
          <RoutingForm users={(users.data ?? []) as { id: string; name: string }[]} assignees={routing.assignee_user_ids ?? []} slaMinutes={routing.sla_minutes ?? 30} />
        </section>
      </PageBody>
    </>
  );
}
