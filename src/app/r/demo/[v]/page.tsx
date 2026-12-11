import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { MobileLp, type Day } from "../../[token]/lp-mobile";

export const metadata: Metadata = { title: { absolute: "無料キャリア面談のご案内（見本）" }, robots: { index: false, follow: false } };

/** 見本の予約枠（平日 10〜18 時、今日の翌日から 5 日分）。見本なので予約は記録しない */
function demoSlots(): Day[] {
  const days: Day[] = [];
  const base = new Date(Date.now() + 9 * 3600_000);
  for (let i = 1; days.length < 5 && i < 14; i++) {
    const d = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate() + i));
    const wd = d.getUTCDay();
    if (wd === 0 || wd === 6) continue;
    const date = d.toISOString().slice(0, 10);
    days.push({ date, slots: [10, 11, 13, 14, 15, 16, 17, 18].map((h) => ({ at: new Date(`${date}T${String(h).padStart(2, "0")}:00:00+09:00`).toISOString(), ok: true, left: 2 })) });
  }
  return days;
}

/** 専用ページ（LP①・LP②・LP③）の見本。社内で見た目を確認する用（P2-DM-16） */
export default async function LpDemoPage({ params }: { params: Promise<{ v: string }> }) {
  const { v } = await params;
  if (v !== "1" && v !== "2" && v !== "3") notFound();
  return (
    <MobileLp variant={Number(v) as 1 | 2 | 3} token="demo" demo slots={Promise.resolve(demoSlots())}
      view={{ response: null, lastName: null, bookedSlot: null, expiresAt: null, expired: false, senderName: "IEGAO 人材事業", senderContact: "（問い合わせ先）", senderAddress: "（住所）" }} />
  );
}
