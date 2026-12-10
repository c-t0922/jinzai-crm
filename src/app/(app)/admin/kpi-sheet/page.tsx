import type { Metadata } from "next";
import { requireUser } from "@/server/auth/session";
import { createSupabaseServer } from "@/lib/supabase/server";
import { PageBody, PageHeader } from "@/components/layout/page";
import { Badge } from "@/components/ui/badge";
import { fmtDateTime } from "@/lib/format";
import { KPI_SHEET_COLUMNS } from "@/lib/kpi-sheet";
import { KpiSheetActions } from "@/features/admin/kpi-sheet-admin";

export const metadata: Metadata = { title: "KPIのスプレッドシート出力" };

type Setting = { key_hash?: string; set_at?: string; last_fetched_at?: string; last_range?: [string, string] };

/** 毎晩 1 時台に取りに来る。最後の取得から 26 時間以上空いたら止まっている可能性 */
function isStale(at: string | undefined) {
  return !at || Date.now() - Date.parse(at) > 26 * 3600 * 1000;
}

export default async function KpiSheetPage() {
  await requireUser("admin.integrations");
  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.from("call_rules").select("value").eq("key", "kpi_sheet_export").maybeSingle();
  const s = (data?.value ?? {}) as Setting;
  const active = !!s.key_hash;
  const stale = active && isStale(s.last_fetched_at);
  return (
    <>
      <PageHeader title="KPIのスプレッドシート出力" description="毎晩 1 時台に、前日までの KPI（件数・金額の集計値だけ）を Google スプレッドシートへ自動で書き出します。氏名・電話番号などの個人情報は書き出しません。" />
      <PageBody className="max-w-3xl space-y-6">
        {error ? (
          <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">設定を読み込めませんでした。時間をおいて再読み込みしてください。</p>
        ) : (
          <section className="rounded-xl border border-border bg-white p-5 shadow-card">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold">連携の状態</h2>
                  {!active ? <Badge tone="slate">未設定</Badge> : stale ? <Badge tone="amber">{s.last_fetched_at ? "昨夜の取得がありません" : "まだ取得されていません"}</Badge> : <Badge tone="emerald">連携中</Badge>}
                </div>
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-xs text-slate-600">
                  <dt>合言葉の発行</dt><dd className="tabular">{active ? fmtDateTime(s.set_at, { withYear: true }) : "—"}</dd>
                  <dt>最後に取得された日時</dt><dd className="tabular">{active ? fmtDateTime(s.last_fetched_at, { withYear: true }) : "—"}</dd>
                  <dt>その時の期間</dt><dd className="tabular">{active && s.last_range ? `${s.last_range[0]} 〜 ${s.last_range[1]}` : "—"}</dd>
                </dl>
              </div>
              <KpiSheetActions active={active} />
            </div>
          </section>
        )}

        <section className="space-y-2 text-sm">
          <h2 className="font-semibold">設定のしかた（約 5 分）</h2>
          <ol className="list-decimal space-y-1 pl-5 text-slate-700">
            <li>書き出し先の Google スプレッドシートを開き、メニューの「拡張機能」→「Apps Script」を開く</li>
            <li>この画面の「合言葉を発行してコードを表示」を押し、表示されたコードをコピーする（コードはこの 1 回だけ表示されます）</li>
            <li>Apps Script に最初から入っているコードを全部消して貼り付け、保存（💾）する</li>
            <li>上の関数の選択で <code className="rounded bg-slate-100 px-1">setup</code> を選んで「実行」→ Google の確認が出たら「権限を確認」→ 自分のアカウント →「詳細」→「（安全ではないページ）に移動」→「許可」</li>
            <li>スプレッドシートに「日次KPI」「今月の進捗」のシートができ、直近 90 日分が入れば完了。以後は毎晩自動で更新されます</li>
          </ol>
          <p className="text-xs text-slate-500">毎晩、直近 7 日分を取り直します（後から入力した架電結果・面談も反映されます）。分母が 0 の率は「—」（未計測）と表示します。合言葉を発行し直すと古いコードは使えなくなるので、貼り替えてください。</p>
        </section>

        <section className="space-y-2 text-sm">
          <h2 className="font-semibold">書き出す項目（日ごと・組織全体）</h2>
          <p className="text-slate-700">{KPI_SHEET_COLUMNS.map((c) => c.label).join("、")}、接続率、アポ率。</p>
          <p className="text-slate-700">「今月の進捗」シート：今月の架電数・接続数・アポ獲得数・売上確定の累計と目標（<a href="/admin/goals" className="text-accent-blue hover:underline">KPI目標設定</a>）・達成率、架電できる残り件数。</p>
        </section>
      </PageBody>
    </>
  );
}
