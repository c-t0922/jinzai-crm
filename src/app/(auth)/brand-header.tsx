import type { AppBrand } from "@/lib/app-brand";
import { BrandMark, BrandName } from "@/components/layout/brand-mark";

/** ログイン系画面の上に出すアプリ名 */
export function BrandHeader({ brand }: { brand: AppBrand }) {
  return (
    <div className="mb-6 flex items-center gap-2">
      <BrandMark mark={brand.mark} size="lg" />
      <div className="min-w-0">
        <p className="text-lg leading-tight"><BrandName name={brand.name} /></p>
        <p className="text-xs text-slate-500">{brand.tagline || "IEGAO 人材事業"}</p>
      </div>
    </div>
  );
}
