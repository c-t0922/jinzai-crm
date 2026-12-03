import type { NextConfig } from "next";

// 社内業務システムのため全画面がユーザー依存の動的データ。
// Cache Components は使わず、従来の動的レンダリングで運用する（docs/02 参照）。
const nextConfig: NextConfig = {
  poweredByHeader: false,
  // エックスサーバー VPS（Docker）用のビルドだけ、Node で単体起動できる形（standalone）で出力する。
  // Cloudflare（OpenNext）のビルドには影響させない（deploy/xserver/Dockerfile が NEXT_OUTPUT=standalone を渡す）
  ...(process.env.NEXT_OUTPUT === "standalone" ? { output: "standalone" as const } : {}),
  // 一度開いた画面は 30 秒間ブラウザ側の結果を再利用し、戻る・行き来を即時表示にする
  // （更新操作後は revalidatePath で破棄される）
  experimental: { staleTimes: { dynamic: 30 } },
  // セキュリティヘッダー（旧 netlify.toml の [[headers]] と同じ。公開先に依存しないよう Next.js 側で付ける）
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "Permissions-Policy", value: "camera=(), geolocation=()" },
        ],
      },
    ];
  },
  allowedDevOrigins: ["127.0.0.1", "localhost"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
