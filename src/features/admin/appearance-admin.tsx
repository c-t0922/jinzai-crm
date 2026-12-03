"use client";
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ArrowDown, ArrowUp, GripVertical, Plus, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { BRAND_IDEAS, type AppBrand } from "@/lib/app-brand";
import { NAV, defaultNavLayout, type NavItem, type NavLayout } from "@/components/layout/nav";
import { updateBrand, updateNavLayout } from "@/server/domain/admin/appearance-actions";

function useAction() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<{ ok: true } | { ok: false; error: string }>, msg: string) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return void toast.error(r.error);
      toast.success(msg);
      router.refresh();
    });
  return { pending, run };
}

// ---------- アプリの名前 ----------
export function BrandForm({ brand, editable }: { brand: AppBrand; editable: boolean }) {
  const { pending, run } = useAction();
  const [v, setV] = useState(brand);
  const dirty = v.name !== brand.name || v.tagline !== brand.tagline || v.mark !== brand.mark;
  return (
    <section className="rounded-xl border border-border bg-white shadow-card" aria-labelledby="brand-h">
      <div className="border-b border-border px-4 py-3">
        <h2 id="brand-h" className="text-sm font-semibold">アプリの名前</h2>
        <p className="text-xs text-slate-500">サイドメニューの上・ログイン画面・ブラウザのタブに出ます。お客様に送る DM や専用ページには出ません。</p>
      </div>
      <div className="grid gap-5 p-4 md:grid-cols-[1fr_240px]">
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-[1fr_88px]">
            <label className="block text-sm">
              <span className="mb-1 block text-xs font-medium text-slate-600">名前（20文字まで）</span>
              <Input value={v.name} maxLength={20} disabled={!editable} onChange={(e) => setV({ ...v, name: e.target.value })} data-testid="brand-name" />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block text-xs font-medium text-slate-600">ロゴの文字</span>
              <Input value={v.mark} maxLength={2} disabled={!editable} onChange={(e) => setV({ ...v, mark: e.target.value })} />
            </label>
          </div>
          <label className="block text-sm">
            <span className="mb-1 block text-xs font-medium text-slate-600">ひとこと（ログイン画面に出ます・30文字まで）</span>
            <Input value={v.tagline} maxLength={30} disabled={!editable} onChange={(e) => setV({ ...v, tagline: e.target.value })} />
          </label>
          {editable ? (
            <div>
              <p className="mb-1.5 text-xs font-medium text-slate-600">名前の案（押すと入力欄に入ります。保存するまで変わりません）</p>
              <ul className="grid gap-2 sm:grid-cols-3">
                {BRAND_IDEAS.map((b) => (
                  <li key={b.name}>
                    <button
                      type="button"
                      onClick={() => setV({ name: b.name, tagline: b.tagline, mark: b.mark })}
                      className={cn(
                        "h-full w-full rounded-lg border px-3 py-2 text-left transition-colors hover:border-accent-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        v.name === b.name ? "border-accent-blue bg-sky-50" : "border-border",
                      )}
                    >
                      <span className="block text-sm font-semibold">{b.name}</span>
                      <span className="block text-[11px] leading-snug text-slate-500">{b.why}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {editable ? (
            <div className="flex gap-2">
              <Button disabled={pending || !dirty} onClick={() => run(() => updateBrand(v), "名前を変更しました。全員の画面に反映されます")} data-testid="brand-save">保存</Button>
              {dirty ? <Button variant="ghost" disabled={pending} onClick={() => setV(brand)}>元に戻す</Button> : null}
            </div>
          ) : null}
        </div>
        {/* 見え方（サイドメニューの上） */}
        <div aria-hidden className="self-start rounded-lg bg-nav p-3 text-white">
          <p className="mb-2 text-[10px] text-slate-400">見え方</p>
          <div className="flex items-center gap-2">
            <span className="grid size-7 shrink-0 place-items-center rounded-md bg-white text-xs font-bold text-primary">{v.mark || "?"}</span>
            <span className="truncate text-sm font-semibold tracking-wide">{v.name || "（名前）"}</span>
          </div>
          {v.tagline ? <p className="mt-2 text-[11px] text-slate-300">{v.tagline}</p> : null}
        </div>
      </div>
    </section>
  );
}

// ---------- メニューの並び ----------
type G = { key: number; label: string; items: string[] };
let seq = 0;
const toState = (l: NavLayout): G[] => l.map((g) => ({ key: ++seq, label: g.label, items: [...g.items] }));
const sameLayout = (a: NavLayout, b: NavLayout) => JSON.stringify(a) === JSON.stringify(b);

export function NavOrderForm({ current, editable }: { current: NavLayout; editable: boolean }) {
  const { pending, run } = useAction();
  const meta = useMemo(() => new Map<string, NavItem>(NAV.flatMap((g) => g.items.map((i) => [i.href, i] as const))), []);
  const [groups, setGroups] = useState<G[]>(() => toState(current));
  const [drag, setDrag] = useState<string | null>(null);
  const layout: NavLayout = groups.map((g) => ({ label: g.label.trim(), items: g.items }));
  const dirty = !sameLayout(layout, current);
  const isDefault = sameLayout(layout, defaultNavLayout());

  /** href を (group gi の index ii の前) に移す */
  const moveTo = (href: string, gi: number, ii: number) =>
    setGroups((prev) => {
      const next = prev.map((g) => ({ ...g, items: [...g.items] }));
      let from = -1;
      let fromIdx = -1;
      next.forEach((g, i) => {
        const k = g.items.indexOf(href);
        if (k >= 0) [from, fromIdx] = [i, k];
      });
      if (from < 0) return prev;
      next[from].items.splice(fromIdx, 1);
      const at = from === gi && fromIdx < ii ? ii - 1 : ii;
      next[gi].items.splice(Math.max(0, Math.min(at, next[gi].items.length)), 0, href);
      return next;
    });
  /** 上下ボタン：グループの端ではとなりのグループへ移る */
  const step = (gi: number, ii: number, d: -1 | 1) => {
    const href = groups[gi].items[ii];
    const t = ii + d;
    if (t >= 0 && t < groups[gi].items.length) return moveTo(href, gi, d === 1 ? t + 1 : t);
    const ng = gi + d;
    if (ng < 0 || ng >= groups.length) return;
    moveTo(href, ng, d === 1 ? 0 : groups[ng].items.length);
  };
  const moveGroup = (gi: number, d: -1 | 1) =>
    setGroups((prev) => {
      const t = gi + d;
      if (t < 0 || t >= prev.length) return prev;
      const next = [...prev];
      [next[gi], next[t]] = [next[t], next[gi]];
      return next;
    });
  const invalid = layout.some((g) => !g.label);

  return (
    <section className="rounded-xl border border-border bg-white shadow-card" aria-labelledby="nav-h">
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-border px-4 py-3">
        <div>
          <h2 id="nav-h" className="text-sm font-semibold">サイドメニューの並び</h2>
          <p className="text-xs text-slate-500">
            ドラッグ、または ↑↓ で並べ替え（グループの一番上・一番下でさらに押すと、となりのグループへ移ります）。保存すると全員のメニューに反映されます。
            各メニューが見えるかどうかは、これまでどおり役割（権限）で決まります。
          </p>
        </div>
        {editable ? (
          <div className="flex shrink-0 gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={pending || isDefault}
              onClick={() => setGroups(toState(defaultNavLayout()))}
              title="おすすめの並び（DMの反応→DM配信 など、関連するものを続けて並べた形）に戻します。保存するまで変わりません"
            >
              <RotateCcw /> おすすめの並びに戻す
            </Button>
            <Button size="sm" disabled={pending || !dirty || invalid} onClick={() => run(() => updateNavLayout(isDefault ? null : layout), "メニューの並びを保存しました")} data-testid="nav-save">
              保存
            </Button>
          </div>
        ) : null}
      </div>
      <div className="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3">
        {groups.map((g, gi) => (
          <div
            key={g.key}
            className={cn("rounded-lg border border-border bg-slate-50/60", drag && "border-dashed")}
            onDragOver={(e) => { if (drag) e.preventDefault(); }}
            onDrop={(e) => { e.preventDefault(); if (drag) moveTo(drag, gi, g.items.length); setDrag(null); }}
          >
            <div className="flex items-center gap-1 border-b border-border px-2 py-1.5">
              <Input
                aria-label={`グループ ${gi + 1} の名前`}
                value={g.label}
                maxLength={20}
                disabled={!editable}
                aria-invalid={!g.label.trim()}
                className="h-8 flex-1 border-transparent bg-transparent px-1.5 font-medium hover:border-border focus-visible:bg-white"
                onChange={(e) => setGroups((p) => p.map((x, i) => (i === gi ? { ...x, label: e.target.value } : x)))}
              />
              {editable ? (
                <>
                  <IconBtn label="グループを上へ" disabled={gi === 0} onClick={() => moveGroup(gi, -1)}><ArrowUp /></IconBtn>
                  <IconBtn label="グループを下へ" disabled={gi === groups.length - 1} onClick={() => moveGroup(gi, 1)}><ArrowDown /></IconBtn>
                  {!g.items.length ? (
                    <IconBtn label="空のグループを削除" onClick={() => setGroups((p) => p.filter((_, i) => i !== gi))}><Trash2 /></IconBtn>
                  ) : null}
                </>
              ) : null}
            </div>
            <ol className="space-y-1 p-1.5">
              {g.items.map((href, ii) => {
                const it = meta.get(href);
                if (!it) return null;
                const first = gi === 0 && ii === 0;
                const last = gi === groups.length - 1 && ii === g.items.length - 1;
                return (
                  <li
                    key={href}
                    draggable={editable}
                    onDragStart={(e) => { setDrag(href); e.dataTransfer.effectAllowed = "move"; }}
                    onDragEnd={() => setDrag(null)}
                    onDragOver={(e) => { if (drag) { e.preventDefault(); e.stopPropagation(); } }}
                    onDrop={(e) => { e.preventDefault(); e.stopPropagation(); if (drag) moveTo(drag, gi, ii); setDrag(null); }}
                    className={cn(
                      "flex items-center gap-1.5 rounded-md border border-border bg-white px-1.5 py-1 text-sm",
                      editable && "cursor-grab active:cursor-grabbing",
                      drag === href && "opacity-40",
                    )}
                    data-testid="nav-order-item"
                  >
                    {editable ? <GripVertical className="size-3.5 shrink-0 text-slate-400" aria-hidden /> : null}
                    <span className="min-w-0 flex-1 truncate">{it.label}</span>
                    {it.phase && it.phase > 1 ? <span className="shrink-0 rounded bg-slate-100 px-1 text-[10px] text-slate-500">準備中</span> : null}
                    {editable ? (
                      <>
                        <IconBtn label={`${it.label}を上へ`} disabled={first} onClick={() => step(gi, ii, -1)}><ArrowUp /></IconBtn>
                        <IconBtn label={`${it.label}を下へ`} disabled={last} onClick={() => step(gi, ii, 1)}><ArrowDown /></IconBtn>
                      </>
                    ) : null}
                  </li>
                );
              })}
              {!g.items.length ? <li className="px-2 py-3 text-center text-xs text-slate-400">ここにドラッグして追加</li> : null}
            </ol>
          </div>
        ))}
        {editable && groups.length < 15 ? (
          <button
            type="button"
            onClick={() => setGroups((p) => [...p, { key: ++seq, label: "新しいグループ", items: [] }])}
            className="flex min-h-24 items-center justify-center gap-1.5 rounded-lg border border-dashed border-border text-sm text-slate-500 hover:border-accent-blue hover:text-accent-blue focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Plus className="size-4" aria-hidden /> グループを追加
          </button>
        ) : null}
      </div>
      {invalid ? <p className="px-4 pb-3 text-xs text-rose-600">グループの名前が空です。名前を入れるか、空のグループを削除してください。</p> : null}
      <p className="px-4 pb-4 text-xs text-slate-500">「準備中」のメニューは、どこに置いてもサイドメニューの一番下「準備中の機能」にまとめて表示されます。</p>
    </section>
  );
}

function IconBtn({ label, children, ...p }: { label: string; children: React.ReactNode; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className="grid size-7 shrink-0 place-items-center rounded text-slate-500 hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-30 [&_svg]:size-3.5"
      {...p}
    >
      {children}
    </button>
  );
}
