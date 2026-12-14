/** 権限定義（docs/06_permission_matrix.md）。画面・API で同じ定義を使う。DB は RLS / RPC で再チェックする。 */
export const ROLES = ["admin", "pm", "team_leader", "caller", "career_advisor", "executive", "advisor"] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABEL: Record<Role, string> = {
  admin: "システム管理者",
  pm: "PM・事業責任者",
  team_leader: "チームリーダー",
  caller: "架電担当者",
  career_advisor: "キャリアアドバイザー",
  executive: "経営陣",
  advisor: "最高顧問責任者",
};

export type Permission =
  | "dashboard.view"
  | "callcenter.use"
  | "contacts.view"
  | "contacts.edit"
  | "contacts.viewAllPhones"
  | "contacts.export"
  | "contacts.bulk"
  | "calllists.manage"
  | "appointments.view"
  | "talent.view"
  | "revenue.view"
  | "analytics.view"
  | "analytics.segments"
  | "admin.view"
  | "admin.users"
  | "admin.integrations"
  | "admin.rules"
  | "admin.consents"
  | "admin.goals"
  | "admin.scripts"
  | "admin.teams"
  | "admin.audit"
  | "suppression.release"
  | "consent.bulk"
  | "dm.manage"
  | "dm.view";

/** 閲覧だけのロール（何も変更できない）。画面で「閲覧のみ」と表示する */
export function isViewOnly(roles: readonly Role[]) {
  return roles.length > 0 && roles.every((r) => r === "executive" || r === "advisor");
}

const MATRIX: Record<Permission, Role[]> = {
  "dashboard.view": ["admin", "pm", "team_leader", "caller", "career_advisor", "executive", "advisor"],
  "callcenter.use": ["admin", "pm", "team_leader", "caller"],
  /** 最高顧問責任者は閲覧のみ（電話番号は伏せる。2026-12-14 社長決定） */
  "contacts.view": ["admin", "pm", "team_leader", "caller", "career_advisor", "advisor"],
  "contacts.edit": ["admin", "pm", "team_leader", "caller", "career_advisor"],
  "contacts.viewAllPhones": ["admin", "pm", "team_leader", "career_advisor"],
  "contacts.export": ["admin", "pm"],
  "contacts.bulk": ["admin", "pm", "team_leader"],
  "calllists.manage": ["admin", "pm", "team_leader"],
  "appointments.view": ["admin", "pm", "team_leader", "caller", "career_advisor"],
  "talent.view": ["admin", "pm", "career_advisor"],
  "revenue.view": ["admin", "pm", "career_advisor", "executive", "advisor"],
  "analytics.view": ["admin", "pm", "team_leader", "caller", "career_advisor", "executive", "advisor"],
  "analytics.segments": ["admin", "pm", "executive", "advisor"],
  "admin.view": ["admin", "pm"],
  "admin.users": ["admin"],
  "admin.integrations": ["admin"],
  "admin.rules": ["admin", "pm"],
  "admin.consents": ["admin", "pm"],
  "admin.goals": ["admin", "pm"],
  "admin.scripts": ["admin", "pm"],
  "admin.teams": ["admin", "pm"],
  "admin.audit": ["admin", "pm"],
  "suppression.release": ["admin"],
  "consent.bulk": ["admin"],
  "dm.manage": ["admin", "pm"],
  /** DM 配信の一覧（集計のみ）を見る。最高顧問責任者は閲覧のみ（2026-12-14） */
  "dm.view": ["admin", "pm", "advisor"],
};

export function can(roles: readonly Role[], perm: Permission) {
  return roles.some((r) => MATRIX[perm].includes(r));
}

/** 兼務は権限の和集合。MFA 必須はシステム管理者だけ（2026-12-01 社長判断。PM 等は不要） */
export function requiresMfa(roles: readonly Role[]) {
  return roles.includes("admin");
}
