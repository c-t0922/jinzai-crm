import { defineCloudflareConfig } from "@opennextjs/cloudflare";

// 全画面がログインユーザー依存の動的描画のため、ISR 用のキャッシュ（R2/KV）は使わない（無料枠のまま運用）。
export default defineCloudflareConfig({});
