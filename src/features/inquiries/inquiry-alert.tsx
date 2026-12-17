"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Inbox } from "lucide-react";
import { createSupabaseBrowser } from "@/lib/supabase/client";
import { cn } from "@/lib/utils";

type Summary = { open: number; overdue: number; latestAt: string | null; latestId: string | null };

const VISIBLE_SEC = 60;
const HIDDEN_SEC = 120;

/**
 * ヘッダーの「未対応の問い合わせ」表示（P4-02）。どの画面にいても新しい問い合わせに気づけるように、
 * ブラウザ→DB で 1 分ごとに件数だけ取りに行き（サーバー負荷なし）、増えたら画面右下に知らせる。
 * 許可されていれば PC の通知も出す。氏名などの個人情報は扱わない。
 */
export function InquiryAlert() {
  const router = useRouter();
  const [s, setS] = useState<Summary | null>(null);
  const lastSeen = useRef<string | null | undefined>(undefined);

  useEffect(() => {
    let stop = false;
    let last = 0;
    const load = async () => {
      last = Date.now();
      const { data, error } = await createSupabaseBrowser().rpc("web_inquiry_open_summary");
      if (stop || error || !data) return;
      const v = data as Summary;
      setS(v);
      if (lastSeen.current === undefined) { lastSeen.current = v.latestAt; return; }
      if (v.latestAt && v.latestAt !== lastSeen.current && (!lastSeen.current || v.latestAt > lastSeen.current)) {
        lastSeen.current = v.latestAt;
        const go = () => router.push(v.latestId ? `/inquiries/${v.latestId}` : "/inquiries");
        toast.info("新しい問い合わせがありました", { action: { label: "開く", onClick: go }, duration: 15000 });
        if (typeof Notification !== "undefined" && Notification.permission === "granted") {
          const n = new Notification("新しい問い合わせがありました", { body: `未対応 ${v.open} 件`, tag: "web-inquiry" });
          n.onclick = () => { window.focus(); go(); n.close(); };
        }
      }
    };
    void load();
    const t = setInterval(() => {
      const wait = (document.visibilityState === "visible" ? VISIBLE_SEC : HIDDEN_SEC) * 1000;
      if (Date.now() - last >= wait - 500) void load();
    }, 15_000);
    return () => { stop = true; clearInterval(t); };
  }, [router]);

  if (!s || s.open === 0) return null;
  return (
    <Link href="/inquiries" data-testid="inquiry-alert"
      className={cn("mr-2 inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium ring-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        s.overdue ? "bg-rose-50 text-rose-700 ring-rose-200" : "bg-amber-50 text-amber-800 ring-amber-200")}
      title={s.overdue ? `初回対応の目安を過ぎた問い合わせが ${s.overdue} 件あります` : undefined}>
      <Inbox className="size-3.5" aria-hidden /> <span className="hidden sm:inline">未対応の問い合わせ</span><span className="sm:hidden">未対応</span> {s.open}件
      {s.overdue ? <span className="hidden sm:inline">（うち遅れ {s.overdue}）</span> : null}
    </Link>
  );
}
