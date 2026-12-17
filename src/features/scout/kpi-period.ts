/** KPI の期間（日本時間の日付。指示書 20 章） */
export const KPI_PERIODS = [
  { key: "today", label: "今日" }, { key: "yesterday", label: "昨日" },
  { key: "this_week", label: "今週" }, { key: "last_week", label: "先週" },
  { key: "this_month", label: "今月" }, { key: "last_month", label: "先月" },
  { key: "custom", label: "期間指定" },
] as const;
export type KpiPeriod = (typeof KPI_PERIODS)[number]["key"];

const DAY = 86400000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const isDate = (v: string | undefined): v is string => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`));

/** today は日本時間の YYYY-MM-DD。週は月曜はじまり */
export function periodRange(p: KpiPeriod, today: string, custom?: { from?: string; to?: string }): { from: string; to: string } {
  const t = Date.parse(`${today}T00:00:00Z`);
  const wd = (new Date(t).getUTCDay() + 6) % 7; // 月=0
  const [y, m] = today.split("-").map(Number);
  switch (p) {
    case "today": return { from: today, to: today };
    case "yesterday": return { from: iso(t - DAY), to: iso(t - DAY) };
    case "this_week": return { from: iso(t - wd * DAY), to: today };
    case "last_week": return { from: iso(t - (wd + 7) * DAY), to: iso(t - (wd + 1) * DAY) };
    case "this_month": return { from: `${today.slice(0, 7)}-01`, to: today };
    case "last_month": {
      const first = Date.UTC(m === 1 ? y - 1 : y, m === 1 ? 11 : m - 2, 1);
      return { from: iso(first), to: iso(Date.UTC(y, m - 1, 1) - DAY) };
    }
    case "custom": {
      const from = isDate(custom?.from) ? custom.from : iso(t - 29 * DAY);
      const to = isDate(custom?.to) ? custom.to : today;
      return from <= to ? { from, to } : { from: to, to: from };
    }
  }
}
