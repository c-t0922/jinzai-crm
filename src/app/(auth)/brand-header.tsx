import type { AppBrand } from "@/lib/app-brand";

/** ログイン系画面の上に出すアプリ名 */
export function BrandHeader({ brand }: { brand: AppBrand }) {
  return (
    <div className="mb-6 flex items-center gap-2">
      <div className="grid size-8 place-items-center rounded-md bg-primary text-sm font-bold text-white">{brand.mark}</div>
      <div>
        <p className="text-base font-semibold leading-tight">{brand.name}</p>
        <p className="text-xs text-slate-500">{brand.tagline || "IEGAO 人材事業"}</p>
      </div>
    </div>
  );
}
