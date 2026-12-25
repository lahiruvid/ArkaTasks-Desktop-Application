"use client";

import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { KrossbookingAlert } from "@/components/sync/krossbooking-alert";
import { RemovedCleanings } from "@/components/sync/removed-cleanings";
import type { SyncWarning } from "@/lib/desktop";
import { warningsOf } from "@/lib/krossbooking-sync";
import { openSettingsSection } from "@/lib/settings-section";
import { useKrossbooking } from "@/lib/use-krossbooking";
import { cn } from "@/lib/utils";

const WARNINGS: Record<
  SyncWarning,
  { title: string; detail: string; className: string }
> = {
  "csv-failed": {
    title: "the CSV failed",
    detail: "All cleanings are here. Some details can be missing",
    className: "border-amber-300 bg-amber-50 text-amber-950 hover:bg-amber-100",
  },
  "arrivals-differ": {
    title: "same-day marks can be missing",
    detail:
      "All cleanings are here. Look in Krossbooking where guests arrive on the same day",
    className: "border-alarm-400 bg-alarm-50 text-alarm-800 hover:bg-alarm-100",
  },
};

/** The last sync worked, but something is missing next to the cleanings. */
function SyncWarnings() {
  const accounts = useKrossbooking()?.accounts ?? [];
  return accounts.flatMap(({ id, name, status }) =>
    warningsOf(status).map(({ warning }) => {
      const { title, detail, className } = WARNINGS[warning];
      return (
        <Link
          key={`${id} ${warning}`}
          href="/settings#krossbooking"
          onClick={() => openSettingsSection("krossbooking")}
          className={cn(
            "flex items-start gap-2 rounded-xl border p-3 text-sm font-bold leading-snug focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            className
          )}
        >
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
          <span className="min-w-0 break-words">
            {name}: {title}
            <span className="block font-medium">{detail}</span>
          </span>
        </Link>
      );
    })
  );
}

/**
 * What the owner has to know about Krossbooking, in the side menu of every page. When there is
 * not enough space, only this scrolls.
 */
export function SideAlerts({ className }: { className?: string }) {
  return (
    <div className={cn("scroll-list space-y-2 empty:hidden", className)}>
      <KrossbookingAlert />
      <RemovedCleanings />
      <SyncWarnings />
    </div>
  );
}
