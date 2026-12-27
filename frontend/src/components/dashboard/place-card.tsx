import {
  AlertTriangle,
  BedDouble,
  CalendarClock,
  Check,
  LogOut,
  StickyNote,
} from "lucide-react";
import { DoubleBedIcon, SingleBedIcon } from "@/components/dashboard/bed-icons";
import { CardCleaners } from "@/components/dashboard/card-cleaners";
import type { PlaceDay, PlaceStatus } from "@/lib/day-overview";
import { sleeps } from "@/lib/job-day";
import {
  bedProblemText,
  guestsText,
  NEXT_UNKNOWN,
  timeTexts,
} from "@/lib/krossbooking-texts";
import { cn } from "@/lib/utils";
import type { KrossbookingDetails } from "@/types/database";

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

/** So that the page can scroll to one place. */
export const placeCardId = (placeId: string) => `place-${placeId}`;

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

function CardLine({
  icon: Icon,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  children: React.ReactNode;
}) {
  return (
    <p className="flex items-start gap-1.5 text-[0.8rem] leading-snug text-slate-900">
      <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 break-words">{children}</span>
    </p>
  );
}

/** Check-out, next check-in, guests, beds and note, as Krossbooking's list has them. */
function KrossbookingLines({
  details,
  day,
}: {
  details: KrossbookingDetails;
  day: string;
}) {
  const { check_in_date, guests, beds_type, notes, next_unknown } = details;
  const times = timeTexts(details, day);
  return (
    <>
      <CardLine icon={LogOut}>
        <span className="card-times">
          <strong className="font-bold">{times.out}</strong>
          <br />
          {times.in ? <strong className="font-bold">{times.in}</strong> : null}
          {times.in && guests !== null ? " · " : ""}
          {guests !== null
            ? guestsText(guests)
            : check_in_date
              ? ""
              : next_unknown
                ? NEXT_UNKNOWN
                : "No next guests yet"}
        </span>
      </CardLine>
      {beds_type ? <CardLine icon={BedDouble}>{beds_type}</CardLine> : null}
      {notes ? <CardLine icon={StickyNote}>{notes}</CardLine> : null}
    </>
  );
}

/** One place on one day. The page shows up to 80 of these, so they stay small. */
export function PlaceCard({
  place,
  day,
  justAssigned = false,
  action,
}: {
  place: PlaceDay;
  /** yyyy-MM-dd */
  day: string;
  justAssigned?: boolean;
  /** The Assign button, for a place without a cleaner. */
  action?: React.ReactNode;
}) {
  const { cleaners, krossbooking } = place;
  return (
    <li
      id={placeCardId(place.propertyId)}
      aria-label={place.name}
      className={cn(
        "relative flex min-w-0 flex-col gap-1.5 rounded-xl border p-2.5",
        look[place.status],
        place.fromKrossbooking && "border-kross-200 bg-kross-50",
        place.bedProblem &&
          "border-alarm-400 bg-alarm-50 shadow-[inset_4px_0_0_theme(colors.alarm.500)]",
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
            <span
              className={cn(
                "shrink-0",
                place.sameDayCheckIn
                  ? "rounded bg-amber-200 px-1 text-[10px] font-bold leading-4 text-amber-950"
                  : "font-semibold text-kross-800"
              )}
            >
              {place.sameDayCheckIn ? "Same-day check-in" : "Krossbooking"}
            </span>
          ) : null}
        </p>
      ) : null}
      {place.bedProblem && krossbooking?.guests ? (
        <p className="-mx-1 flex items-center gap-1.5 rounded-md bg-alarm-200 px-2 py-0.5 text-[0.8rem] font-bold leading-tight text-alarm-800">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
          {bedProblemText(
            place.bedProblem,
            krossbooking.guests,
            sleeps({
              single_beds: place.singleBeds,
              double_beds: place.doubleBeds,
            })
          )}
        </p>
      ) : (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <BedCount count={place.singleBeds} kind="single" />
          <BedCount count={place.doubleBeds} kind="double" />
        </p>
      )}
      {place.removedFromList ? (
        <p className="card-times w-fit rounded bg-slate-200 px-1.5 font-semibold leading-5 text-slate-900">
          No longer in Krossbooking
        </p>
      ) : krossbooking ? (
        <KrossbookingLines details={krossbooking} day={day} />
      ) : null}
      {place.plannedFor ? (
        <CardLine icon={CalendarClock}>
          Planned for <strong className="font-bold">{place.plannedFor}</strong>
        </CardLine>
      ) : null}
      {place.note ? (
        <p
          title={place.note}
          className="flex items-center gap-1 text-xs text-slate-700"
        >
          <StickyNote className="h-3.5 w-3.5 shrink-0" aria-hidden />
          <span className="truncate">{place.note}</span>
        </p>
      ) : null}
      <div className="mt-auto pt-0.5">
        {action ?? <CardCleaners cleaners={cleaners} />}
      </div>
    </li>
  );
}
