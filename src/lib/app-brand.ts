import { z } from "zod";

/**
 * アプリの名前（2026-12-03 社長指示：「人材CRM」ではやる気が出ないので変える）。
 * 管理者設定「アプリ名・メニューの並び」からいつでも変えられる。保存値が無いときはこの既定値。
 */
export const appBrandSchema = z.object({
  name: z.string().trim().min(1, "名前を入力してください").max(20, "名前は 20 文字以内にしてください"),
  tagline: z.string().trim().max(30, "ひとことは 30 文字以内にしてください"),
  mark: z.string().trim().min(1, "ロゴの文字を入力してください").max(2, "ロゴの文字は 2 文字以内にしてください"),
});
export type AppBrand = z.infer<typeof appBrandSchema>;

export const DEFAULT_BRAND: AppBrand = { name: "スカウトスケバン", tagline: "いい人材、見逃さない。", mark: "ス" };

/** 名前の候補（設定画面でワンタップで試せる） */
export const BRAND_IDEAS: (AppBrand & { why: string })[] = [
  { ...DEFAULT_BRAND, why: "社長が決めた名前（2026-12-03）。強気にスカウトしていく" },
  { name: "エール", tagline: "人の未来に、エールを。", mark: "エ", why: "電話もDMも、相手の次の一歩を応援する仕事。かける側も元気が出る名前" },
  { name: "ヒトガオ", tagline: "人の笑顔をつなぐ", mark: "ヒ", why: "IEGAO（家の笑顔）の人材版。会社名とつながる" },
];

export function parseBrand(v: unknown): AppBrand {
  const r = appBrandSchema.safeParse(v);
  return r.success ? r.data : DEFAULT_BRAND;
}
