import type { Metadata } from "next";
import { requireUser } from "@/server/auth/session";
import { PageBody, PageHeader } from "@/components/layout/page";
import { getBrand, getNav } from "@/server/settings/app-settings";
import { BrandForm, NavOrderForm } from "@/features/admin/appearance-admin";

export const metadata: Metadata = { title: "アプリ名・メニューの並び" };

export default async function AppearancePage() {
  const me = await requireUser("admin.rules");
  const editable = me.roles.includes("admin");
  const [brand, nav] = await Promise.all([getBrand(), getNav()]);
  const current = nav.map((g) => ({ label: g.label, items: g.items.map((i) => i.href) }));
  return (
    <>
      <PageHeader
        title="アプリ名・メニューの並び"
        description={editable ? "変更は保存するとすぐ全員の画面に反映され、操作ログに記録されます。" : "閲覧のみ（変更はシステム管理者が行います）"}
      />
      <PageBody className="space-y-6">
        <BrandForm key={JSON.stringify(brand)} brand={brand} editable={editable} />
        <NavOrderForm key={JSON.stringify(current)} current={current} editable={editable} />
      </PageBody>
    </>
  );
}
