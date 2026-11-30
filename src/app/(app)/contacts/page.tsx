import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ChevronLeft, ChevronRight, ChevronsLeft } from "lucide-react";
import { requireUser } from "@/server/auth/session";
import { createSupabaseServer } from "@/lib/supabase/server";
import { PageBody, PageHeader } from "@/components/layout/page";
import { ErrorState } from "@/components/states";
import { can } from "@/lib/permissions";
import { ContactsTable, type ContactRow } from "@/features/contacts/contacts-table";
import { ContactsFilters } from "@/features/contacts/contacts-filters";
import { filterFromParams, type SP } from "@/lib/contact-filter";

export const metadata: Metadata = { title: "顧客一覧" };

export default async function ContactsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const me = await requireUser("contacts.view");
  const sp = await searchParams;
  const supabase = await createSupabaseServer();
  const filter = filterFromParams(sp);
  // 1 ページの件数（50／100／200）。全件は一度に取得せず、キーセット方式でページ送りする
  const per = [50, 100, 200].includes(Number(sp.per)) ? Number(sp.per) : 50;
  const page = Math.max(1, Math.floor(Number(sp.page) || 1));
  const [res, saved, users] = await Promise.all([
    supabase.rpc("contacts_search", {
      p: { q: sp.q, phone: sp.phone, email: sp.email, filter, sort: sp.sort ?? "created_desc", cursor: sp.cursor, limit: per },
    }),
    supabase.from("saved_searches").select("id,name,params").order("created_at"),
    can(me.roles, "contacts.bulk") ? supabase.from("user_roles").select("user_id, users!inner(id,name)").in("role", ["caller", "team_leader"]) : Promise.resolve({ data: [] }),
  ]);
  const rows = (res.data?.rows ?? []) as ContactRow[];
  const last = rows.at(-1);
  const sortKey = sp.sort ?? "created_desc";
  const cursorKey = last
    ? { created_desc: last.created_at, inquiry_desc: last.first_inquiry_at, last_called_desc: last.last_called_at, name_asc: last.name }[sortKey] ?? last.created_at
    : null;
  const nextCursor = res.data?.hasMore && last ? Buffer.from(JSON.stringify({ k: cursorKey, id: last.id })).toString("base64") : null;
  const countParams = { q: sp.q, phone: sp.phone, email: sp.email, filter };
  const from = (page - 1) * per + 1;
  const qs = (patch: SP) => {
    const p = new URLSearchParams(Object.entries({ ...sp, ...patch }).filter(([, v]) => v) as [string, string][]);
    return `/contacts?${p.toString()}`;
  };
  const assignees = ((users.data ?? []) as { users: { id: string; name: string } | { id: string; name: string }[] }[])
    .map((r) => (Array.isArray(r.users) ? r.users[0] : r.users))
    .filter((u, i, a) => u && a.findIndex((x) => x.id === u.id) === i);

  // 前のページへ戻るためのカーソル履歴（URL に保持。キーセット方式のため）
  const prevStack = (sp.prev ?? "").split(".").filter(Boolean);
  const nextHref = nextCursor ? qs({ cursor: nextCursor, page: String(page + 1), prev: [...prevStack, sp.cursor ?? "_"].slice(-30).join(".") }) : null;
  // 履歴は直近 30 ページ分だけ保持（URL が長くなりすぎないように）。それより前は最初のページへ戻る
  const prevHref = page > 1 && !prevStack.length ? qs({ cursor: undefined, page: undefined, prev: undefined }) : page > 1 ? qs({ cursor: prevStack.at(-1) === "_" ? undefined : prevStack.at(-1), page: page > 2 ? String(page - 1) : undefined, prev: prevStack.slice(0, -1).join(".") || undefined }) : null;
  const firstHref = page > 1 ? qs({ cursor: undefined, page: undefined, prev: undefined }) : null;
  const btn = "inline-flex h-9 items-center gap-1 rounded-md border border-border bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50";
  const off = "inline-flex h-9 items-center gap-1 rounded-md border border-border bg-slate-50 px-3 text-xs text-slate-300";
  const pager = (pos: "top" | "bottom") => (
    <nav aria-label={pos === "top" ? "ページ送り（上）" : "ページ送り"} className="flex flex-wrap items-center justify-between gap-2" data-testid={`contacts-pager-${pos}`}>
      <p className="tabular text-xs text-slate-600">
        {rows.length ? <><b className="text-slate-900">{from.toLocaleString("ja-JP")}〜{(from + rows.length - 1).toLocaleString("ja-JP")}</b> 件目</> : "0 件"}
        <Suspense fallback={<span className="text-slate-400"> ／ 全件数を集計中…</span>}>
          <TotalCount params={countParams} per={per} page={page} />
        </Suspense>
      </p>
      <div className="flex flex-wrap items-center gap-1.5">
        {pos === "top" ? (
          <span className="mr-1 flex items-center gap-1 text-xs text-slate-500">表示件数
            {[50, 100, 200].map((n) => (
              <Link key={n} href={qs({ per: n === 50 ? undefined : String(n), cursor: undefined, page: undefined, prev: undefined })} aria-current={per === n ? "true" : undefined}
                className={per === n ? "rounded-md bg-primary px-2 py-1 font-medium text-white" : "rounded-md px-2 py-1 hover:bg-slate-100"}>{n}</Link>
            ))}
          </span>
        ) : null}
        {firstHref ? <Link className={btn} href={firstHref} aria-label="最初のページへ"><ChevronsLeft className="size-4" /></Link> : <span className={off} aria-hidden><ChevronsLeft className="size-4" /></span>}
        {prevHref ? <Link className={btn} href={prevHref}><ChevronLeft className="size-4" />前へ</Link> : <span className={off}><ChevronLeft className="size-4" />前へ</span>}
        {nextHref ? <Link className={btn} href={nextHref} data-testid={`contacts-next-${pos}`}>次へ<ChevronRight className="size-4" /></Link> : <span className={off}>次へ<ChevronRight className="size-4" /></span>}
      </div>
    </nav>
  );

  return (
    <>
      <PageHeader title="顧客一覧" description="全件をページ送りで表示します（検索・絞り込みはサーバー側で行い、1 ページ 50〜200 件ずつ取得）" />
      <PageBody className="space-y-3">
        <ContactsFilters params={sp} saved={(saved.data ?? []) as { id: string; name: string; params: Record<string, string> }[]} />
        {res.error ? null : pager("top")}
        {res.error ? (
          <ErrorState description="検索条件を見直して、もう一度お試しください。" />
        ) : (
          <ContactsTable
            rows={rows}
            filter={filter}
            canBulk={can(me.roles, "contacts.bulk")}
            canExport={can(me.roles, "contacts.export")}
            showFullPhone={can(me.roles, "contacts.viewAllPhones")}
            assignees={assignees}
            sort={sortKey}
            sortHrefs={Object.fromEntries(["created_desc", "inquiry_desc", "last_called_desc", "name_asc"].map((k) => [k, qs({ sort: k, cursor: undefined, page: undefined, prev: undefined })]))}
          />
        )}
        {pager("bottom")}
      </PageBody>
    </>
  );
}

/** 条件に一致する全件数（一覧の表示を待たせないよう別に取得する） */
async function TotalCount({ params, per, page }: { params: Record<string, unknown>; per: number; page: number }) {
  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.rpc("contacts_search_count", { p: params });
  if (error || data === null) return <span className="text-slate-400"> ／ 全件数は取得できませんでした</span>;
  const total = Number(data);
  return (
    <span>
      {" "}／ 全 <b className="text-slate-900" data-testid="contacts-total">{total.toLocaleString("ja-JP")}</b> 件
      <span className="text-slate-400">（{page.toLocaleString("ja-JP")} / {Math.max(1, Math.ceil(total / per)).toLocaleString("ja-JP")} ページ）</span>
    </span>
  );
}
