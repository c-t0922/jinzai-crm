import { getBrand } from "@/server/settings/app-settings";
import { BrandHeader } from "./brand-header";

/** ログイン系画面の共通枠 */
export async function AuthShell({ title, children, footer }: { title: string; children: React.ReactNode; footer?: React.ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-surface px-4">
      <div className="w-full max-w-sm">
        <BrandHeader brand={await getBrand()} />
        <div className="rounded-xl border border-border bg-white shadow-card p-6">
          <h1 className="mb-4 text-lg font-semibold">{title}</h1>
          {children}
        </div>
        {footer}
      </div>
    </main>
  );
}
