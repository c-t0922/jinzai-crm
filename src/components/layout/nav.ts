import { z } from "zod";
import type { Permission } from "@/lib/permissions";

export type NavItem = { href: string; label: string; icon: string; perm: Permission; phase?: number };
export type NavGroup = { label: string; items: NavItem[] };

/**
 * サイドバー構成（指示書 04）。phase が 1 より大きいものは「準備中」グループにまとめて畳む
 * （毎日使うメニューを上に、使わないものを目に入れない）。
 */
export const NAV: NavGroup[] = [
  {
    label: "メイン",
    items: [
      { href: "/dashboard", label: "ホーム", icon: "LayoutDashboard", perm: "dashboard.view" },
      { href: "/call-center", label: "架電センター", icon: "PhoneCall", perm: "callcenter.use" },
      { href: "/contacts", label: "顧客一覧", icon: "Users", perm: "contacts.view" },
      { href: "/call-lists", label: "架電リスト管理", icon: "ListChecks", perm: "calllists.manage" },
    ],
  },
  {
    // 外部 HP・LP・記事メディア（Codex 側で制作）からの新規問い合わせ。既存住宅リストへの DM とは分ける（P4-02）
    label: "新規反響",
    items: [{ href: "/inquiries", label: "新規反響（Web問い合わせ）", icon: "Inbox", perm: "inquiries.view" }],
  },
  {
    // 反応を見る → 次の配信を作る、をつなげて並べる（2026-12-03 社長指示）
    label: "DM",
    items: [
      { href: "/dm-live", label: "DMの反応", icon: "BellRing", perm: "callcenter.use" },
      { href: "/dm", label: "DM配信（メール・SMS）", icon: "Mail", perm: "dm.manage" },
      // DM を送った人との個別のやり取り（P2-DM-18）
      { href: "/messages", label: "SMSのやり取り", icon: "MessageCircle", perm: "callcenter.use" },
    ],
  },
  {
    label: "アポ・予定",
    items: [
      { href: "/appointments", label: "アポイント管理", icon: "CalendarCheck", perm: "appointments.view" },
      { href: "/calendar", label: "カレンダー", icon: "CalendarDays", perm: "appointments.view" },
      { href: "/tasks", label: "タスク管理", icon: "CheckSquare", perm: "appointments.view" },
    ],
  },
  {
    label: "人材事業管理",
    items: [
      { href: "/candidates", label: "求職者管理", icon: "UserRound", perm: "talent.view", phase: 3 },
      { href: "/interviews", label: "キャリア面談管理", icon: "MessagesSquare", perm: "talent.view", phase: 3 },
      { href: "/jobs", label: "求人管理", icon: "Briefcase", perm: "talent.view", phase: 3 },
      { href: "/companies", label: "企業管理", icon: "Building2", perm: "talent.view", phase: 3 },
      { href: "/applications", label: "選考進捗管理", icon: "KanbanSquare", perm: "talent.view", phase: 3 },
      { href: "/placements", label: "成約・売上管理", icon: "JapaneseYen", perm: "revenue.view", phase: 3 },
    ],
  },
  {
    label: "分析",
    items: [
      { href: "/analytics/sales", label: "営業分析", icon: "LineChart", perm: "analytics.view" },
      { href: "/analytics/members", label: "担当者別実績", icon: "Trophy", perm: "analytics.view" },
      { href: "/analytics/lists", label: "リスト別分析", icon: "ListOrdered", perm: "analytics.view" },
      { href: "/analytics/hours", label: "時間帯別分析", icon: "Clock", perm: "analytics.view" },
      { href: "/analytics/sources", label: "流入経路別分析", icon: "Route", perm: "analytics.view" },
      { href: "/analytics/channels", label: "集客経路別KPI", icon: "Sparkles", perm: "analytics.channels" },
      { href: "/analytics/segments", label: "顧客分析（性別・年代・地域）", icon: "Users", perm: "analytics.segments" },
    ],
  },
  {
    label: "管理者設定",
    items: [
      { href: "/admin/users", label: "ユーザー管理", icon: "UserCog", perm: "admin.users" },
      { href: "/admin/teams", label: "チーム管理", icon: "UsersRound", perm: "admin.teams" },
      { href: "/admin/goals", label: "KPI目標設定", icon: "Target", perm: "admin.goals" },
      { href: "/admin/kpi-sheet", label: "KPIのスプレッドシート出力", icon: "FileSpreadsheet", perm: "admin.integrations" },
      { href: "/admin/import", label: "顧客取り込み", icon: "Upload", perm: "admin.integrations" },
      { href: "/admin/kintone", label: "kintone連携", icon: "Database", perm: "admin.integrations", phase: 2 },
      { href: "/admin/lp", label: "Web問い合わせ連携（APIキー）", icon: "Globe", perm: "admin.integrations" },
      { href: "/admin/inquiry-channels", label: "集客経路・集客費用", icon: "Waypoints", perm: "admin.rules" },
      { href: "/admin/cti", label: "CTI連携", icon: "Headphones", perm: "admin.integrations", phase: 2 },
      { href: "/admin/scripts", label: "トークスクリプト管理", icon: "FileText", perm: "admin.scripts" },
      { href: "/admin/call-rules", label: "架電ルール設定", icon: "SlidersHorizontal", perm: "admin.rules" },
      { href: "/admin/consents", label: "個人情報・利用許諾管理", icon: "ShieldCheck", perm: "admin.consents" },
      { href: "/admin/audit-logs", label: "操作ログ", icon: "ScrollText", perm: "admin.audit" },
      { href: "/admin/appearance", label: "アプリ名・メニューの並び", icon: "Palette", perm: "admin.rules" },
    ],
  },
];

/**
 * 画面（管理者設定「アプリ名・メニューの並び」）で保存した並び。グループ名と、その中に並べる画面の href だけを持つ。
 * 表示名・アイコン・権限はコード側の NAV が正（保存値で権限を広げられないようにする）。
 */
export const navLayoutSchema = z
  .array(z.object({ label: z.string().trim().min(1).max(20), items: z.array(z.string().max(100)).max(80) }))
  .max(15);
export type NavLayout = z.infer<typeof navLayoutSchema>;

/** 既定の並び（保存値が無い・壊れているときもこれ） */
export const defaultNavLayout = (): NavLayout => NAV.map((g) => ({ label: g.label, items: g.items.map((i) => i.href) }));

/**
 * 保存された並びを NAV に当てはめる。
 * - 知らない href・重複は捨てる
 * - 保存後に増えた画面（並びに無いもの）は、既定のグループ（無ければ同名グループを末尾に作る）の最後に足す
 */
export function applyNavLayout(layout: unknown): NavGroup[] {
  const parsed = navLayoutSchema.safeParse(layout);
  if (!parsed.success || !parsed.data.length) return NAV;
  const known = new Map<string, { item: NavItem; group: string }>();
  for (const g of NAV) for (const i of g.items) known.set(i.href, { item: i, group: g.label });
  const used = new Set<string>();
  const out: NavGroup[] = [];
  for (const g of parsed.data) {
    const items: NavItem[] = [];
    for (const href of g.items) {
      const k = known.get(href);
      if (!k || used.has(href)) continue;
      used.add(href);
      items.push(k.item);
    }
    const same = out.find((x) => x.label === g.label);
    if (same) same.items.push(...items);
    else out.push({ label: g.label, items });
  }
  for (const [href, k] of known) {
    if (used.has(href)) continue;
    let g = out.find((x) => x.label === k.group);
    if (!g) out.push((g = { label: k.group, items: [] }));
    g.items.push(k.item);
  }
  return out;
}

/** スマートフォン下部のタブ（権限で絞り、先頭から最大 4 つ＋「メニュー」） */
export const MOBILE_TABS: NavItem[] = [
  { href: "/dashboard", label: "ホーム", icon: "LayoutDashboard", perm: "dashboard.view" },
  { href: "/call-center", label: "架電", icon: "PhoneCall", perm: "callcenter.use" },
  { href: "/contacts", label: "顧客", icon: "Users", perm: "contacts.view" },
  { href: "/appointments", label: "アポ", icon: "CalendarCheck", perm: "appointments.view" },
  { href: "/analytics/members", label: "担当者別", icon: "Trophy", perm: "analytics.view" },
  { href: "/analytics/sales", label: "分析", icon: "LineChart", perm: "analytics.view" },
];
