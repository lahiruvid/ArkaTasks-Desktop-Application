"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Calendar,
  Home,
  Building2,
  FileText,
  Users,
  Menu,
  X,
  Settings,
  LogOut,
  QrCode,
} from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { SideAlerts } from "@/components/sync/side-alerts";
import { Button } from "@/components/ui/button";
import { usePhonePage } from "@/components/layout/phone-page-dialog";
import { useSignOut } from "@/components/layout/sign-out-dialog";
import { getSettings, SYNC_EVENT } from "@/lib/store";

const navItems = [
  { href: "/", label: "Dashboard", icon: Home },
  { href: "/calendar", label: "Schedule", icon: Calendar },
  { href: "/properties", label: "Properties", icon: Building2 },
  { href: "/employees", label: "Employees", icon: Users },
  { href: "/reports", label: "Reports", icon: FileText },
  { href: "/settings", label: "Settings", icon: Settings },
];

function isActivePath(pathname: string, href: string) {
  return (
    pathname === href ||
    pathname === `${href}/` ||
    (href !== "/" && pathname.startsWith(href))
  );
}

function useCompanyName() {
  const [company, setCompany] = useState("DClean");
  useEffect(() => {
    const sync = () =>
      setCompany(getSettings().company_name.trim() || "DClean");
    sync();
    window.addEventListener(SYNC_EVENT, sync);
    return () => window.removeEventListener(SYNC_EVENT, sync);
  }, []);
  return company;
}

function BrandMark({ compact = false }: { compact?: boolean }) {
  const company = useCompanyName();
  return (
    <div className="flex items-center gap-3 min-w-0">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/favicon.svg"
        alt=""
        width={compact ? 36 : 40}
        height={compact ? 36 : 40}
        className={cn(
          "shrink-0 rounded-xl shadow-sm",
          compact ? "h-9 w-9" : "h-10 w-10"
        )}
      />
      <div className="flex flex-col items-start leading-none min-w-0">
        <span
          className={cn(
            "font-black tracking-tight text-slate-900",
            compact ? "text-lg" : "text-xl"
          )}
        >
          ArkaTasks
        </span>
        <span className="mt-0.5 text-xs font-semibold tracking-wider uppercase text-slate-500 truncate">
          {company}
        </span>
      </div>
    </div>
  );
}

function usePrefetchAppRoutes() {
  const router = useRouter();
  useEffect(() => {
    for (const item of navItems) {
      void router.prefetch(item.href);
    }
  }, [router]);
}

export function Sidebar() {
  const pathname = usePathname();
  const signOut = useSignOut();
  const phonePage = usePhonePage();
  const company = useCompanyName();
  usePrefetchAppRoutes();

  return (
    <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r bg-white shadow-sm">
      <div className="flex h-16 shrink-0 items-center border-b px-4">
        <BrandMark />
      </div>
      <nav aria-label="Main" className="flex-1 space-y-1 p-3">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = isActivePath(pathname, item.href);
          return (
            <Link
              key={item.href}
              href={item.href}
              prefetch
              aria-current={isActive ? "page" : undefined}
              className={cn(
                "flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm transition-colors",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                isActive
                  ? "bg-primary font-semibold text-primary-foreground"
                  : "font-medium text-slate-700 hover:bg-slate-100 hover:text-slate-900"
              )}
            >
              <Icon
                className={cn("h-5 w-5", !isActive && "text-slate-500")}
                aria-hidden
              />
              {item.label}
            </Link>
          );
        })}
        <button
          type="button"
          onClick={phonePage.open}
          className="flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-100 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <QrCode className="h-5 w-5 text-slate-500" aria-hidden />
          Phone QR
        </button>
      </nav>
      <SideAlerts className="mx-3 mb-3" />
      <div className="shrink-0 border-t p-4 space-y-3">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-full gap-2"
          onClick={signOut.open}
        >
          <LogOut className="h-4 w-4" aria-hidden />
          Sign out
        </Button>
        <p className="text-center text-xs text-slate-500">
          ArkaTasks · {company}
        </p>
      </div>
      {signOut.dialog}
      {phonePage.dialog}
    </aside>
  );
}

export function MobileNav() {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const signOut = useSignOut();
  const phonePage = usePhonePage();
  usePrefetchAppRoutes();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <header className="lg:hidden sticky top-0 z-40 border-b bg-white shadow-sm">
      <div className="flex h-14 items-center justify-between px-4 gap-2">
        <BrandMark compact />
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setOpen(!open)}
          aria-label={open ? "Close menu" : "Open menu"}
          aria-expanded={open}
          aria-controls="mobile-menu"
        >
          {open ? (
            <X className="h-6 w-6" aria-hidden />
          ) : (
            <Menu className="h-6 w-6" aria-hidden />
          )}
        </Button>
      </div>
      <SideAlerts className="mx-4 mb-2 max-h-[40vh]" />
      {open && (
        <nav
          id="mobile-menu"
          aria-label="Main"
          className="absolute inset-x-0 top-full max-h-[calc(100vh-3.5rem)] space-y-1 overflow-y-auto border-b border-t bg-white p-2 shadow-lg"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = isActivePath(pathname, item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                prefetch
                onClick={() => setOpen(false)}
                aria-current={isActive ? "page" : undefined}
                className={cn(
                  "flex min-h-12 items-center gap-3 rounded-lg px-3 text-base",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  isActive
                    ? "bg-primary font-semibold text-primary-foreground"
                    : "font-medium text-slate-700 active:bg-slate-100"
                )}
              >
                <Icon
                  className={cn("h-5 w-5", !isActive && "text-slate-500")}
                  aria-hidden
                />
                {item.label}
              </Link>
            );
          })}
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              phonePage.open();
            }}
            className="flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-base font-medium text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:bg-slate-100"
          >
            <QrCode className="h-5 w-5 text-slate-500" aria-hidden />
            Phone QR
          </button>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              signOut.open();
            }}
            className="flex min-h-12 w-full items-center gap-3 rounded-lg border-t px-3 text-base font-medium text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:bg-slate-100"
          >
            <LogOut className="h-5 w-5 text-slate-500" aria-hidden />
            Sign out
          </button>
        </nav>
      )}
      {signOut.dialog}
      {phonePage.dialog}
    </header>
  );
}
