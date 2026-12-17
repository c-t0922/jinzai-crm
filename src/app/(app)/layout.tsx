import { MobileNav, Sidebar } from "@/components/layout/sidebar";
import { GlobalSearch } from "@/components/layout/global-search";
import { can } from "@/lib/permissions";
import { IdleLogout, UserMenu } from "@/components/layout/user-menu";
import { InquiryAlert } from "@/features/inquiries/inquiry-alert";
import { requireUser } from "@/server/auth/session";
import { getAutoLogoutMinutes, getBrand, getNav } from "@/server/settings/app-settings";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // ユーザー情報と設定（アプリ名・メニューの並び・自動ログアウト）を並行で取得。設定は 1 回の問い合わせ
  const [me, nav, brand, idle] = await Promise.all([requireUser(), getNav(), getBrand(), getAutoLogoutMinutes()]);
  return (
    <div className="flex h-dvh overflow-hidden">
      <Sidebar roles={me.roles} nav={nav} brand={brand} />
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-border bg-white pl-12 pr-2 md:pl-4 md:pr-3">
          <div className="min-w-0 flex-1">{can(me.roles, "contacts.view") ? <GlobalSearch /> : null}</div>
          {process.env.NODE_ENV !== "production" ? (
            <span className="mr-3 hidden rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 lg:inline">
              開発環境・架空データ
            </span>
          ) : null}
          {can(me.roles, "inquiries.view") ? <InquiryAlert /> : null}
          <UserMenu name={me.name} roles={me.roles} unread={me.unreadNotifications} />
        </header>
        <main className="relative min-h-0 flex-1 overflow-y-auto pb-[calc(3.5rem+env(safe-area-inset-bottom))] has-[[data-page=call-center]]:pb-0 md:pb-0">{children}</main>
      </div>
      <MobileNav roles={me.roles} nav={nav} brand={brand} />
      <IdleLogout minutes={idle} />
    </div>
  );
}
