import { cn } from "@/lib/utils";

/**
 * ロゴ（スケバン風）：深紅の地に金の刺繍風ステッチ、太い文字を少し傾けて。
 * 文字は管理者設定の「ロゴの文字」。色は固定（ステータス色とは別のブランド色）。
 */
export function BrandMark({ mark, size = "md", className }: { mark: string; size?: "md" | "lg"; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        "relative grid shrink-0 place-items-center overflow-hidden rounded-[6px] bg-[#b4122d] text-white shadow-[inset_0_-2px_0_rgba(0,0,0,0.25)]",
        size === "lg" ? "size-9 text-[17px]" : "size-7 text-[13px]",
        className,
      )}
    >
      {/* 刺繍のステッチ */}
      <span className="pointer-events-none absolute inset-[2px] rounded-[4px] border border-dashed border-[#f0c75e]/90" />
      {/* セーラー襟の白いライン */}
      <span className="pointer-events-none absolute -right-1.5 bottom-[3px] h-[2px] w-1/2 -rotate-[30deg] bg-white/80" />
      <span className="relative -rotate-[8deg] font-brand leading-none [text-shadow:1px_1px_0_rgba(0,0,0,0.35)]">{mark}</span>
    </span>
  );
}

/** アプリ名の文字（太い見出し書体・少しだけ斜め） */
export function BrandName({ name, className }: { name: string; className?: string }) {
  return <span className={cn("truncate font-brand tracking-wide", className)}>{name}</span>;
}
