"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";

/**
 * どの画面からでも顧客を探せる検索（「/」キーでフォーカス）。
 * 数字だけなら電話番号、@ を含めばメール、それ以外は氏名・カナとして顧客一覧で検索する（サーバー側でページング）。
 */
export function GlobalSearch() {
  const router = useRouter();
  const ref = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable)) return;
      // 架電センターでは / をショートカットに使わない（誤操作防止）
      if (location.pathname.startsWith("/call-center")) return;
      e.preventDefault();
      ref.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <form
      role="search"
      className="relative w-full max-w-sm"
      onSubmit={(e) => {
        e.preventDefault();
        const v = q.trim();
        if (!v) return;
        const digits = v.replace(/[-\s()（）]/g, "");
        const key = /^\+?\d{4,}$/.test(digits) ? "phone" : v.includes("@") ? "email" : "q";
        router.push(`/contacts?${key}=${encodeURIComponent(key === "phone" ? digits : v)}`);
        ref.current?.blur();
      }}
    >
      <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
      <input
        ref={ref}
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="顧客を検索（氏名・電話・メール）"
        aria-label="顧客を検索"
        className="h-9 w-full rounded-md border border-transparent bg-surface pl-8 pr-8 text-[13px] outline-none transition-colors placeholder:text-slate-400 hover:border-border focus:border-accent-blue focus:bg-white"
      />
      <kbd className="pointer-events-none absolute right-2 top-1/2 hidden -translate-y-1/2 rounded border border-border bg-white px-1 text-[10px] text-slate-400 lg:block">/</kbd>
    </form>
  );
}
