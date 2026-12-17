"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import {
  LayoutDashboard, PhoneCall, Users, ListChecks, CalendarCheck, CalendarDays, CheckSquare, UserRound, MessagesSquare, Briefcase, Building2, KanbanSquare, JapaneseYen, LineChart, Trophy, ListOrdered, Clock, Route, UserCog, UsersRound, Target, Database, Globe, Headphones, FileText, SlidersHorizontal, ShieldCheck, ScrollText, Upload, Mail, BellRing, MessageCircle, Palette, FileSpreadsheet, Circle, PhoneForwarded, Send, BarChart3,
  ChevronDown, ChevronsLeft, ChevronsRight, Menu, X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { can, type Role } from "@/lib/permissions";
import { MOBILE_TABS, type NavGroup, type NavItem } from "./nav";
import type { AppBrand } from "@/lib/app-brand";
import { BrandMark, BrandName } from "./brand-mark";

const ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  LayoutDashboard, PhoneCall, Users, ListChecks, CalendarCheck, CalendarDays, CheckSquare, UserRound, MessagesSquare, Briefcase, Building2, KanbanSquare, JapaneseYen, LineChart, Trophy, ListOrdered, Clock, Route, UserCog, UsersRound, Target, Database, Globe, Headphones, FileText, SlidersHorizontal, ShieldCheck, ScrollText, Upload, Mail, BellRing, MessageCircle, Palette, FileSpreadsheet, Circle, PhoneForwarded, Send, BarChart3,
};

function Icon({ name, className }: { name: string; className?: string }) {
  const C = ICONS[name] ?? Circle;
  return <C className={className} aria-hidden />;
}

const isActive = (path: string, href: string) => path === href || path.startsWith(href + "/");

function Item({ i, collapsed, onNavigate, path }: { i: NavItem; collapsed: boolean; onNavigate?: () => void; path: string }) {
  const active = isActive(path, i.href);
  return (
    <li>
      <Link
        href={i.href}
        onClick={onNavigate}
        title={collapsed ? i.label : undefined}
        aria-current={active ? "page" : undefined}
        className={cn(
          "relative flex h-9 items-center gap-2.5 rounded-md px-2.5 text-[13px] text-slate-300 transition-colors hover:bg-white/[0.07] hover:text-white md:h-8",
          active && "bg-white/[0.12] font-medium text-white before:absolute before:inset-y-1.5 before:left-0 before:w-[3px] before:rounded-full before:bg-sky-300",
          collapsed && "justify-center px-0",
        )}
      >
        <Icon name={i.icon} className="size-4 shrink-0" />
        {!collapsed ? <span className="truncate">{i.label}</span> : null}
      </Link>
    </li>
  );
}

function NavList({ nav, roles, collapsed, onNavigate }: { nav: NavGroup[]; roles: Role[]; collapsed: boolean; onNavigate?: () => void }) {
  const path = usePathname();
  const [showSoon, setShowSoon] = useState(false);
  const soon = nav.flatMap((g) => g.items).filter((i) => i.phase && i.phase > 1 && can(roles, i.perm));
  return (
    <nav aria-label="メインメニュー" className="flex-1 overflow-y-auto px-2 py-3">
      {nav.map((g, gi) => {
        const items = g.items.filter((i) => can(roles, i.perm) && !(i.phase && i.phase > 1));
        if (!items.length) return null;
        return (
          <div key={`${gi}-${g.label}`} className="mb-4">
            {!collapsed ? <p className="mb-1 px-2.5 text-[11px] font-medium tracking-wide text-slate-400/80">{g.label}</p> : <div className="mx-2 mb-1 border-t border-white/10" />}
            <ul className="space-y-0.5">
              {items.map((i) => <Item key={i.href} i={i} collapsed={collapsed} onNavigate={onNavigate} path={path} />)}
            </ul>
          </div>
        );
      })}
      {soon.length && !collapsed ? (
        <div className="mb-2 border-t border-white/10 pt-2">
          <button
            type="button"
            onClick={() => setShowSoon((v) => !v)}
            aria-expanded={showSoon}
            className="flex h-8 w-full items-center gap-2 rounded-md px-2.5 text-[12px] text-slate-400 hover:bg-white/[0.07] hover:text-slate-200"
          >
            <ChevronDown className={cn("size-3.5 transition-transform", !showSoon && "-rotate-90")} aria-hidden />
            準備中の機能（{soon.length}）
          </button>
          {showSoon ? (
            <ul className="mt-0.5 space-y-0.5 opacity-80">
              {soon.map((i) => <Item key={i.href} i={i} collapsed={false} onNavigate={onNavigate} path={path} />)}
            </ul>
          ) : null}
        </div>
      ) : null}
    </nav>
  );
}

function Brand({ brand, collapsed }: { brand: AppBrand; collapsed: boolean }) {
  return (
    <Link href="/dashboard" className={cn("flex h-12 items-center gap-2 border-b border-white/10 px-3", collapsed && "justify-center px-0")} aria-label={`${brand.name}（ホームへ）`} title={brand.tagline || undefined}>
      <BrandMark mark={brand.mark} />
      {!collapsed ? <BrandName name={brand.name} className="text-[15px]" /> : null}
    </Link>
  );
}

export function Sidebar({ roles, nav, brand }: { roles: Role[]; nav: NavGroup[]; brand: AppBrand }) {
  const path = usePathname();
  const [collapsed, setCollapsed] = useState(path.startsWith("/call-center"));
  return (
    <aside className={cn("hidden shrink-0 flex-col bg-nav text-white transition-[width] md:flex", collapsed ? "w-14" : "w-56")}>
      <Brand brand={brand} collapsed={collapsed} />
      <NavList nav={nav} roles={roles} collapsed={collapsed} />
      <button
        type="button"
        onClick={() => setCollapsed((v) => !v)}
        className="flex h-10 items-center justify-center border-t border-white/10 text-slate-400 hover:text-white"
        aria-label={collapsed ? "メニューを広げる" : "メニューを折りたたむ"}
      >
        {collapsed ? <ChevronsRight className="size-4" /> : <ChevronsLeft className="size-4" />}
      </button>
    </aside>
  );
}

/**
 * スマートフォン：画面下のタブ（親指で届く位置に主要 4 画面）＋「メニュー」で全メニュー。
 * 架電センターでは結果入力の操作領域を広く取るため表示しない（左上のメニューから移動）。
 */
export function MobileNav({ roles, nav, brand }: { roles: Role[]; nav: NavGroup[]; brand: AppBrand }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const tabs = MOBILE_TABS.filter((t) => can(roles, t.perm)).slice(0, 4);
  const inCallCenter = path.startsWith("/call-center");
  return (
    <>
      <button type="button" className="fixed left-1.5 top-1.5 z-30 grid size-9 place-items-center rounded-md text-slate-700 md:hidden" aria-label="メニューを開く" onClick={() => setOpen(true)}>
        <Menu className="size-5" />
      </button>
      {inCallCenter ? null : (
        <nav aria-label="主要メニュー" className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-border bg-white/95 backdrop-blur md:hidden">
          <ul className="grid h-14" style={{ gridTemplateColumns: `repeat(${tabs.length + 1}, minmax(0, 1fr))` }}>
            {tabs.map((t) => {
              const active = isActive(path, t.href);
              return (
                <li key={t.href}>
                  <Link href={t.href} aria-current={active ? "page" : undefined} className={cn("flex h-full flex-col items-center justify-center gap-0.5 text-[10.5px]", active ? "font-semibold text-primary" : "text-slate-500")}>
                    <Icon name={t.icon} className={cn("size-5", active && "text-accent-blue")} />
                    {t.label}
                  </Link>
                </li>
              );
            })}
            <li>
              <button type="button" onClick={() => setOpen(true)} className="flex h-full w-full flex-col items-center justify-center gap-0.5 text-[10.5px] text-slate-500" aria-label="すべてのメニューを開く">
                <Menu className="size-5" aria-hidden />
                メニュー
              </button>
            </li>
          </ul>
        </nav>
      )}
      {open ? (
        <div className="fixed inset-0 z-40 md:hidden" role="dialog" aria-modal="true" aria-label="メニュー">
          <div className="absolute inset-0 bg-slate-900/40" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] animate-rise flex-col bg-nav text-white">
            <div className="flex h-12 items-center justify-between border-b border-white/10 pr-2">
              <Brand brand={brand} collapsed={false} />
              <button type="button" className="grid size-10 place-items-center" aria-label="メニューを閉じる" onClick={() => setOpen(false)}>
                <X className="size-5" />
              </button>
            </div>
            <NavList nav={nav} roles={roles} collapsed={false} onNavigate={() => setOpen(false)} />
          </aside>
        </div>
      ) : null}
    </>
  );
}
