import Link from "next/link";
import {
  AlertTriangle,
  BedDouble,
  BedSingle,
  CheckCircle2,
  Circle,
  StickyNote,
  UserPlus,
} from "lucide-react";
import {
  initials,
  textColorOn,
  type PlaceCleaner,
  type PlaceDay,
  type PlaceStatus,
} from "@/lib/day-overview";
import { cn } from "@/lib/utils";

const statusStyle: Record<
  PlaceStatus,
  { label: string; icon: typeof Circle; pill: string; card: string }
> = {
  "not-started": {
    label: "Not started",
    icon: Circle,
    pill: "bg-slate-100 text-slate-700",
    card: "border-slate-200 bg-white",
  },
  "no-cleaner": {
    label: "No cleaner",
    icon: AlertTriangle,
    pill: "bg-amber-200 text-amber-950",
    card: "border-amber-300 bg-amber-50",
  },
  cleaned: {
    label: "Cleaned",
    icon: CheckCircle2,
    pill: "bg-emerald-700 text-white",
    card: "border-emerald-300 bg-emerald-50",
  },
};

function BedCount({
  icon: Icon,
  count,
  kind,
}: {
  icon: typeof BedSingle;
  count: number;
  kind: string;
}) {
  return (
    <span
      className={cn(
        "flex items-center gap-1.5 text-sm",
        count > 0 ? "text-slate-800" : "text-slate-600"
      )}
    >
      <Icon className="h-5 w-5 shrink-0 text-slate-500" aria-hidden />
      <span>
        <strong className="text-base font-bold tabular-nums">{count}</strong>{" "}
        {kind}
      </span>
    </span>
  );
}

function Cleaner({ cleaner }: { cleaner: PlaceCleaner }) {
  return (
    <li className="flex min-w-0 items-center gap-2">
      <span
        aria-hidden
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold"
        style={{
          backgroundColor: cleaner.color,
          color: textColorOn(cleaner.color),
        }}
      >
        {initials(cleaner.name)}
      </span>
      <span className="min-w-0 break-words text-sm font-medium text-slate-900">
        {cleaner.name}
      </span>
    </li>
  );
}

/** One place on one day. Solid background: this is what the owner reads first. */
export function PlaceCard({
  place,
  scheduleHref,
}: {
  place: PlaceDay;
  scheduleHref: string;
}) {
  const style = statusStyle[place.status];
  const StatusIcon = style.icon;
  return (
    <li
      aria-label={place.name}
      className={cn(
        "flex flex-col gap-3 rounded-xl border p-4 shadow-sm",
        style.card
      )}
    >
      <div>
        <div className="flex items-start justify-between gap-2">
          <h4 className="min-w-0 break-words text-base font-bold leading-snug text-slate-900">
            {place.name}
          </h4>
          <span
            className={cn(
              "flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-xs font-semibold",
              style.pill
            )}
          >
            <StatusIcon className="h-3.5 w-3.5" aria-hidden />
            {style.label}
          </span>
        </div>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-600">
          <span
            className={cn(
              "rounded px-1.5 py-0.5 font-semibold",
              place.fromKrossbooking
                ? "bg-sky-100 text-sky-900"
                : "bg-slate-200/70 text-slate-700"
            )}
          >
            {place.fromKrossbooking ? "Krossbooking" : "Added by you"}
          </span>
          {place.owner ? <span>{place.owner}</span> : null}
        </p>
      </div>

      <p className="flex flex-wrap gap-x-4 gap-y-1">
        <BedCount icon={BedSingle} count={place.singleBeds} kind="single" />
        <BedCount icon={BedDouble} count={place.doubleBeds} kind="double" />
      </p>

      {place.note ? (
        <p className="flex items-start gap-1.5 text-sm text-slate-700">
          <StickyNote
            className="mt-0.5 h-4 w-4 shrink-0 text-slate-500"
            aria-hidden
          />
          <span className="min-w-0 break-words">Note: {place.note}</span>
        </p>
      ) : null}

      <div className="mt-auto border-t border-slate-900/10 pt-3">
        {place.cleaners.length > 0 ? (
          <ul className="flex flex-col gap-2" aria-label="Cleaners">
            {place.cleaners.map((c) => (
              <Cleaner key={c.id} cleaner={c} />
            ))}
          </ul>
        ) : (
          <Link
            href={scheduleHref}
            aria-label={`Assign a cleaner to ${place.name}`}
            className="flex min-h-11 items-center justify-center gap-2 rounded-lg border border-amber-400 bg-white px-3 text-sm font-semibold text-amber-950 transition-colors hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-900 focus-visible:ring-offset-2"
          >
            <UserPlus className="h-4 w-4" aria-hidden />
            Assign a cleaner
          </Link>
        )}
      </div>
    </li>
  );
}
