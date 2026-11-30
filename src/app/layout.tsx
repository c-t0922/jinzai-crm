import type { Metadata } from "next";
import { connection } from "next/server";
import { Toaster } from "sonner";
import { supabaseAnonKey, supabaseUrl } from "@/lib/supabase/env";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "人材CRM", template: "%s | 人材CRM" },
  description: "人材事業専用CRM",
  robots: { index: false, follow: false },
};

export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // 接続先を実行時に読むため、ビルド時の静的生成をしない（全画面がもともと動的描画）
  await connection();
  return (
    <html lang="ja">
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
