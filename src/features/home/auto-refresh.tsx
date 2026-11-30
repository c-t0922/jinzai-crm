"use client";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";

const fmt = (d: Date) => d.toLocaleTimeString("ja-JP", { timeZone: "Asia/Tokyo", hour: "2-digit", minute: "2-digit" });

/**
 * ホームの数値を自動更新する（画面が表示されている間だけ 60 秒ごと＋画面に戻ったとき）。
 * 架電結果を保存すると DB の集計にすぐ反映されるため、ここで再取得すれば全画面の数字が揃う。
 */
export function AutoRefresh({ at, intervalSec = 60 }: { at: string; intervalSec?: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [label, setLabel] = useState(() => fmt(new Date(at)));
  useEffect(() => {
    // サーバーで描画した時刻を、再取得のたびに表示へ反映する（外部データとの同期）
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLabel(fmt(new Date(at)));
  }, [at]);
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") start(() => router.refresh());
    };
    const t = setInterval(refresh, intervalSec * 1000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearInterval(t);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [router, intervalSec]);
  return (
    <button
      type="button"
      onClick={() => start(() => router.refresh())}
      className="inline-flex h-9 items-center gap-1.5 rounded-md px-2 text-xs text-slate-500 hover:bg-white hover:text-slate-800"
      aria-label={`最新の数値に更新（最終更新 ${label}）`}
    >
      <RefreshCw className={cn("size-3.5", pending && "animate-spin")} aria-hidden />
      <span className="tabular">{label} 更新</span>
    </button>
  );
}
