"use client";

import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { missingDays } from "@/lib/krossbooking-sync";
import { openSettingsSection } from "@/lib/settings-section";
import { isFailing, useKrossbooking } from "@/lib/use-krossbooking";
import { cn } from "@/lib/utils";

/** In the side menu, on every page, for as long as a Krossbooking account fails. */
export function KrossbookingAlert({ className }: { className?: string }) {
  const failing = useKrossbooking()?.accounts.filter(isFailing) ?? [];
  if (failing.length === 0) return null;
  const [first] = failing;
  const what = first.status.error?.login ? "login failed" : "sync failed";
  const isMissing = failing.some((a) => missingDays(a.status).length > 0);
  return (
    <Link
      href="/settings#krossbooking"
      onClick={() => openSettingsSection("krossbooking")}
      className={cn(
        "flex items-start gap-2 rounded-xl border border-alarm-400 bg-alarm-50 p-3 text-sm font-bold leading-snug text-alarm-800 hover:bg-alarm-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-alarm-800",
        className
      )}
    >
      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
      <span className="min-w-0 break-words">
        {failing.length === 1
          ? `${first.name}: ${what}`
          : `Krossbooking problem: ${failing.length} accounts`}
        <span className="block font-medium">
          {isMissing
            ? "Krossbooking places are missing"
            : "Krossbooking changes are missing"}
        </span>
        <span className="mt-0.5 block font-semibold underline">Fix it now</span>
      </span>
    </Link>
  );
}
