import "server-only";
import { cache } from "react";
import { createSupabaseServer } from "@/lib/supabase/server";

type Counts = { calls: number; connects: number; appointments: number };

export type HomeSummary = {
  scope: "all" | "team" | "user";
  now: string;
  periods: Record<"today" | "yesterdaySameTime" | "yesterday" | "lastWeekSameTime" | "month", Counts>;
  goals: { calls: number | null; connects: number | null; appointments: number | null };
  businessDays: { total: number; elapsed: number };
  series: { day: string; calls: number; appointments: number }[];
  members: (Counts & { userId: string; name: string; isMe: boolean; monthAppointments: number; monthGoal: number | null; lastCallAt: string | null })[];
  pending: {
    recallDue: number; recallLaterToday: number; newLeads: number; callable: number; myCallable: number;
    apptsToday: number; apptsNeedResult: number; handoffs: number; tasksOverdue: number; unread: number;
  };
  upcoming: { contactId: string; name: string; at: string }[];
  apptsTodayList: { id: string; at: string; method: string; status: string; name: string | null; advisor: string | null }[];
};

/** ホーム画面の集計（DB の home_summary() が唯一の定義。範囲は権限に応じて DB 側で決まる） */
export const getHomeSummary = cache(async (p: { userId?: string; teamId?: string } = {}): Promise<HomeSummary> => {
  const supabase = await createSupabaseServer();
  const { data, error } = await supabase.rpc("home_summary", { p: { userId: p.userId ?? "", teamId: p.teamId ?? "" } });
  if (error) throw new Error(`ホームの集計に失敗しました（${error.code ?? "unknown"}）`);
  return data as HomeSummary;
});
