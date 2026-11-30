"use server";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { createSupabaseServer } from "@/lib/supabase/server";
import { authorize, AppError } from "@/server/auth/session";
import { ruleSchema, type FilterNode } from "@/lib/filter-schema";
import { parseIncome, segmentFilter, segmentName, type AgeKey, type EmpKey } from "@/lib/call-list-segments";

type R<T> = { ok: true; data: T } | { ok: false; error: string };

export type { FilterNode } from "@/lib/filter-schema";

function fail(e: unknown): { ok: false; error: string } {
  if (e instanceof AppError) return { ok: false, error: e.message };
  const m = e instanceof Error ? e.message : String(e);
  if (m.includes("FORBIDDEN")) return { ok: false, error: "権限がありません" };
  if (m.includes("VALIDATION") || m.includes("INVALID_FILTER")) return { ok: false, error: "条件または入力内容を確認してください" };
  console.error("[call-lists] action failed", m.slice(0, 160));
  return { ok: false, error: "処理に失敗しました" };
}

export type Preview = { matched: number; callable: number; excludedSuppressed: number; excludedConsent: number; excludedInvalidPhone: number; excludedClosed: number; excludedAssigned: number };

export async function previewList(filter: FilterNode): Promise<R<Preview>> {
  try {
    await authorize("calllists.manage");
    const supabase = await createSupabaseServer();
    const { data, error } = await supabase.rpc("cl_preview", { p_filter: ruleSchema.parse(filter) });
    if (error) throw new Error(error.message);
    return { ok: true, data };
  } catch (e) {
    return fail(e);
  }
}

export async function createList(input: { name: string; description?: string; type: "static" | "dynamic"; teamId?: string | null; priority: number; filter: FilterNode }): Promise<R<string>> {
  try {
    await authorize("calllists.manage");
    const p = z
      .object({ name: z.string().trim().min(1).max(80), description: z.string().max(300).optional(), type: z.enum(["static", "dynamic"]), teamId: z.uuid().nullish(), priority: z.number().int().min(1).max(999), filter: ruleSchema })
      .parse(input);
    const supabase = await createSupabaseServer();
    const { data, error } = await supabase.rpc("cl_create", { p_name: p.name, p_filter: p.filter, p_type: p.type, p_team: p.teamId ?? null, p_priority: p.priority, p_description: p.description ?? null });
    if (error) throw new Error(error.message);
    revalidatePath("/call-lists");
    return { ok: true, data };
  } catch (e) {
    return fail(e);
  }
}

export async function assignEven(listId: string, userIds: string[], maxPerUser?: number | null): Promise<R<Record<string, number>>> {
  try {
    await authorize("calllists.manage");
    const supabase = await createSupabaseServer();
    const { data, error } = await supabase.rpc("cl_assign_even", {
      p_list: z.uuid().parse(listId),
      p_users: z.array(z.uuid()).min(1).parse(userIds),
      p_max_per_user: maxPerUser ? z.number().int().min(1).max(10000).parse(maxPerUser) : null,
    });
    if (error) throw new Error(error.message);
    revalidatePath(`/call-lists/${listId}`);
    return { ok: true, data };
  } catch (e) {
    return fail(e);
  }
}

export async function setListStatus(listId: string, status: "active" | "paused" | "archived"): Promise<R<null>> {
  try {
    await authorize("calllists.manage");
    const supabase = await createSupabaseServer();
    const { error } = await supabase.rpc("cl_set_status", { p_list: z.uuid().parse(listId), p_status: status });
    if (error) throw new Error(error.message);
    revalidatePath(`/call-lists/${listId}`);
    revalidatePath("/call-lists");
    return { ok: true, data: null };
  } catch (e) {
    return fail(e);
  }
}

export async function refreshList(listId: string): Promise<R<number>> {
  try {
    await authorize("calllists.manage");
    const supabase = await createSupabaseServer();
    const { data, error } = await supabase.rpc("cl_refresh", { p_list: z.uuid().parse(listId) });
    if (error) throw new Error(error.message);
    revalidatePath(`/call-lists/${listId}`);
    return { ok: true, data };
  } catch (e) {
    return fail(e);
  }
}

// ---- 区分表から一括作成（P2-CL-01：都道府県 → 雇用形態 → 年齢） ----
const prefSchema = z.string().trim().min(1).max(10);
const cellKeySchema = z.object({ emp: z.enum(["F", "S", "P", "D", "O"]), age: z.enum(["2", "3", "4", "5", "X"]) });

export type PrefCount = { pref: string; n: number; lists: number; assigned: number };
export type SegmentCount = { emp: EmpKey; age: AgeKey; n: number; inList: number };
export type SegmentList = { id: string; name: string; members: number; assigned: number; status: string };

export async function getPrefCounts(): Promise<R<PrefCount[]>> {
  try {
    await authorize("calllists.manage");
    const supabase = await createSupabaseServer();
    const [counts, summary] = await Promise.all([
      supabase.rpc("cl_segment_counts", { p_pref: null }),
      supabase.rpc("cl_pref_list_summary"),
    ]);
    if (counts.error) throw new Error(counts.error.message);
    if (summary.error) throw new Error(summary.error.message);
    const n = z.array(z.object({ pref: z.string(), n: z.number() })).parse(counts.data ?? []);
    const sm = new Map(z.array(z.object({ pref: z.string(), lists: z.number(), assigned: z.number() })).parse(summary.data ?? []).map((x) => [x.pref, x]));
    // 全員割当済みで未割当 0 人の都道府県も、リストがあれば一覧に出す
    const prefs = new Map(n.map((x) => [x.pref, { ...x, lists: 0, assigned: 0 }]));
    sm.forEach((v, k) => prefs.set(k, { pref: k, n: prefs.get(k)?.n ?? 0, lists: v.lists, assigned: v.assigned }));
    const out = [...prefs.values()].sort((a, b) => b.n + b.assigned - (a.n + a.assigned));
    return { ok: true, data: out };
  } catch (e) {
    return fail(e);
  }
}

/** 都道府県の 雇用形態 × 年齢 の人数（未割当の架電可能者）と、作成済みの区分リスト */
export async function getSegmentCounts(pref: string, income: string[] | null = null): Promise<R<{ cells: SegmentCount[]; lists: SegmentList[] }>> {
  try {
    await authorize("calllists.manage");
    const p = prefSchema.parse(pref);
    const supabase = await createSupabaseServer();
    const [counts, lists] = await Promise.all([
      supabase.rpc("cl_segment_counts", { p_pref: p }),
      supabase.rpc("cl_segment_lists", { p_pref: p, p_income: parseIncome(income) }),
    ]);
    if (counts.error) throw new Error(counts.error.message);
    if (lists.error) throw new Error(lists.error.message);
    const cells = z.array(cellKeySchema.extend({ n: z.number(), inList: z.number() })).parse(counts.data ?? []);
    const ls = z.array(z.object({ id: z.string(), name: z.string(), members: z.number(), assigned: z.number(), status: z.string() })).parse(lists.data ?? []);
    return { ok: true, data: { cells, lists: ls } };
  } catch (e) {
    return fail(e);
  }
}

/** 選んだ区分を 1 区分 1 リストで作る。条件はサーバー側で組み立てる（画面から条件を受け取らない）。同名の稼働中リストがあれば作らない */
export async function createSegmentList(pref: string, cell: { emp: EmpKey; age: AgeKey }): Promise<R<{ id: string | null; name: string; skipped: boolean }>> {
  try {
    await authorize("calllists.manage");
    const p = prefSchema.parse(pref);
    const c = cellKeySchema.parse(cell);
    const name = segmentName(p, c.emp, c.age);
    const supabase = await createSupabaseServer();
    const { data: dup } = await supabase.from("call_lists").select("id").eq("name", name).neq("status", "archived").limit(1);
    if (dup?.length) return { ok: true, data: { id: dup[0].id, name, skipped: true } };
    const { data, error } = await supabase.rpc("cl_create", {
      p_name: name, p_filter: segmentFilter(p, c.emp, c.age), p_type: "static", p_team: null, p_priority: 100,
      p_description: "区分表から作成（都道府県 → 雇用形態 → 年齢）",
    });
    if (error) throw new Error(error.message);
    revalidatePath("/call-lists");
    return { ok: true, data: { id: data, name, skipped: false } };
  } catch (e) {
    return fail(e);
  }
}
