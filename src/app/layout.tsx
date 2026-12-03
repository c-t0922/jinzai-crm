import type { Metadata } from "next";
import { connection } from "next/server";
import { headers } from "next/headers";
import { Dela_Gothic_One } from "next/font/google";
import { Toaster } from "sonner";
import { supabaseAnonKey, supabaseUrl } from "@/lib/supabase/env";
import { getBrand } from "@/server/settings/app-settings";
import "./globals.css";

// ロゴ・アプリ名だけに使う太い見出し書体（スケバン風）。使った文字の分だけ読み込まれ、先読みはしない
const brandFont = Dela_Gothic_One({ weight: "400", subsets: ["latin"], display: "swap", preload: false, variable: "--font-brand-face" });

export async function generateMetadata(): Promise<Metadata> {
  // お客様向けの専用ページ（/r/）は題名を各ページで決めるので、設定の読み込み（DB 往復）を省く
  if ((await headers()).get("x-lp")) return { robots: { index: false, follow: false } };
  // アプリ名は管理者設定で変えられる（タブの題名にも反映）
  const { name } = await getBrand();
  return {
    title: { default: name, template: `%s | ${name}` },
    description: "人材事業専用CRM",
    robots: { index: false, follow: false },
  };
}

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // 接続先を実行時に読むため、ビルド時の静的生成をしない（全画面がもともと動的描画）
  await connection();
  return (
    <html lang="ja" className={brandFont.variable}>
      <head>
        {/* ブラウザ用 Supabase クライアントの接続先（実行時の環境変数。anon キーは公開前提の鍵） */}
        <meta name="supabase-url" content={supabaseUrl()} />
        <meta name="supabase-anon-key" content={supabaseAnonKey()} />
      </head>
      <body>
        {children}
        <Toaster position="top-right" richColors closeButton />
      </body>
    </html>
  );
}
