import { Check, StickyNote } from "lucide-react";
import { DoubleBedIcon, SingleBedIcon } from "@/components/dashboard/bed-icons";
import { CleanerAvatar } from "@/components/dashboard/cleaner-avatar";
import type { PlaceDay, PlaceStatus } from "@/lib/day-overview";
import { cn } from "@/lib/utils";

const look: Record<PlaceStatus, string> = {
  "not-started": "border-slate-200 bg-white",
  "no-cleaner": "border-amber-400 bg-amber-50",
  cleaned: "border-emerald-300 bg-emerald-50",
};

const statusText: Record<PlaceStatus, string> = {
  "not-started": "Not cleaned yet",
  "no-cleaner": "No cleaner yet",
  cleaned: "Cleaned",
};

function BedCount({
  count,
  kind,
}: {
  count: number;
  kind: "single" | "double";
}) {
  return (
    <span
      className={cn(
        "flex items-center gap-1 text-[0.8rem] text-slate-800",
        count === 0 && "opacity-60"
      )}
    >
      {kind === "single" ? <SingleBedIcon /> : <DoubleBedIcon />}
      <strong className="text-sm font-bold tabular-nums">{count}</strong> {kind}
    </span>
  );
}

/** One place on one day. The page shows up to 80 of these, so they stay small. */
export function PlaceCard({
  place,
  justAssigned = false,
  action,
}: {
  place: PlaceDay;
  justAssigned?: boolean;
  /** The Assign button, for a place without a cleaner. */
  action?: React.ReactNode;
}) {
  const { cleaners } = place;
  const names =
    cleaners.length === 1
      ? cleaners[0].name
      : cleaners.map((c) => c.name.split(" ")[0]).join(", ");
  return (
    <li
      aria-label={place.name}
      className={cn(
        "relative flex min-w-0 flex-col gap-1.5 rounded-xl border p-2.5",
        look[place.status],
        justAssigned && "border-primary ring-4 ring-primary/15"
      )}
    >
      {justAssigned ? (
        <span className="absolute -top-2.5 right-2 rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-white">
          Just assigned
        </span>
      ) : null}
      <div className="flex items-start justify-between gap-1.5">
        <h3
          title={place.name}
          className="line-clamp-2 min-w-0 break-words text-[0.95rem] font-bold leading-snug text-slate-900"
        >
          {place.name}
        </h3>
        {place.status === "cleaned" ? (
          <span
            aria-hidden
            className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-emerald-700 text-white"
          >
            <Check className="h-3.5 w-3.5" strokeWidth={3} />
          </span>
        ) : null}
        <span className="sr-only">{statusText[place.status]}</span>
      </div>
      {place.owner || place.fromKrossbooking ? (
        <p className="flex items-center justify-between gap-2 text-xs">
          <span title={place.owner} className="truncate text-slate-600">
            {place.owner}
          </span>
          {place.fromKrossbooking ? (
            <span className="shrink-0 font-semibold text-blue-700">
              Krossbooking
            </span>
          ) : null}
        </p>
      ) : null}
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <BedCount count={place.singleBeds} kind="single" />
        <BedCount count={place.doubleBeds} kind="double" />
      </p>
      {place.note ? (
        <p
          title={place.note}
          className="flex items-center gap-1 text-xs text-slate-700"
        >
          <StickyNote className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span className="truncate">{place.note}</span>
        </p>
      ) : null}
      {place.checkIn ? (
        <p className="text-xs font-semibold text-amber-950">{place.checkIn}</p>
      ) : null}
      <div className="mt-auto pt-0.5">
        {action ?? (
          <p
            title={cleaners.map((c) => c.name).join(", ")}
            className="flex min-w-0 items-center gap-2"
          >
            <span className="flex shrink-0 -space-x-1">
              {cleaners.slice(0, 3).map((c) => (
                <CleanerAvatar
                  key={c.id}
                  name={c.name}
                  color={c.color}
                  className="ring-2 ring-white"
                />
              ))}
            </span>
            <span className="truncate text-sm font-medium text-slate-900">
              {names}
            </span>
          </p>
        )}
      </div>
    </li>
  );
}
