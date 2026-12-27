"use client";

import { AlertTriangle } from "lucide-react";
import { KrossbookingAlert } from "@/components/sync/krossbooking-alert";
import { missingLines } from "@/lib/krossbooking-missing";
import { syncDays } from "@/lib/krossbooking-sync";
import {
  useKrossbooking,
  type AccountWithStatus,
} from "@/lib/use-krossbooking";
import { cn } from "@/lib/utils";

const ALL_HERE = "All check-outs are in the Schedule.";

function Alert({
  title,
  lines,
  className,
}: {
  title: string;
  lines: string[];
  className: string;
}) {
  return (
    <div
      role="status"
      className={cn(
        "flex items-start gap-2 rounded-xl border p-3 text-sm font-bold leading-snug",
        className
      )}
    >
      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
      <div className="min-w-0 break-words">
        {title}
        {lines.map((line) => (
          <p key={line} className="mt-0.5 font-medium">
            {line}
          </p>
        ))}
      </div>
    </div>
  );
}

/** The sync of this account worked, but details next to its check-outs are missing. */
function MissingDetailsAlerts({ hotel_id, status }: AccountWithStatus) {
  const days = syncDays().flatMap((day) => status.missing?.[day] ?? []);
  const lines = missingLines(days);
  const csvFailed = days.some((day) => day.warnings.includes("csv-failed"));
  return (
    <>
      {lines.length > 0 ? (
        <Alert
          title={`${hotel_id}: details not found in Krossbooking`}
          lines={[...lines, ALL_HERE]}
          className="border-alarm-400 bg-alarm-50 text-alarm-800"
        />
      ) : null}
      {csvFailed ? (
        <Alert
          title={`${hotel_id}: the CSV failed`}
          lines={[
            `${ALL_HERE} The address or the note of a place can be missing.`,
          ]}
          className="border-amber-300 bg-amber-50 text-amber-950"
        />
      ) : null}
    </>
  );
}

/**
 * What the owner has to know about Krossbooking, in the side menu of every page. When there is
 * not enough space, only this scrolls.
 */
export function SideAlerts({ className }: { className?: string }) {
  const accounts = useKrossbooking()?.accounts ?? [];
  return (
    <div className={cn("scroll-list space-y-2 empty:hidden", className)}>
      <KrossbookingAlert />
      {accounts.map((account) => (
        <MissingDetailsAlerts key={account.id} {...account} />
      ))}
    </div>
  );
}
