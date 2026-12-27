import { AlertTriangle } from "lucide-react";
import { isSameDayCheckIn, sleeps, type BedProblem } from "@/lib/job-day";
import { unreadText } from "@/lib/krossbooking-missing";
import {
  arrivalText,
  bedProblemText,
  guestsText,
  NEXT_UNKNOWN,
  sameDayTimes,
  timeTexts,
} from "@/lib/krossbooking-texts";
import { cn } from "@/lib/utils";
import type { Job, KrossbookingDetails } from "@/types/database";

/** In front of the name, so that the row is as high as the others. */
export function UnreadMark({
  unread,
}: {
  unread: NonNullable<KrossbookingDetails["unread"]>;
}) {
  const text = unreadText(unread);
  return (
    <span role="img" aria-label={text} title={text}>
      <AlertTriangle
        className="mr-0.5 inline h-3.5 w-3.5 align-[-2px] text-alarm-700"
        aria-hidden
      />
    </span>
  );
}

/**
 * Two small lines under the place name: the times, then the guests with the note. Together
 * with the name they are as high as an ordinary row, because there are up to 80 rows.
 */
export function KrossbookingRowLines({
  job,
  details,
  day,
  problem,
  isRemoved,
}: {
  job: Job;
  details: KrossbookingDetails;
  day: string;
  problem: BedProblem | null;
  /** Krossbooking's newest list does not have it any more. */
  isRemoved: boolean;
}) {
  const guests =
    details.guests !== null
      ? guestsText(details.guests)
      : details.next_unknown
        ? NEXT_UNKNOWN
        : "";
  const timesLine = (short: boolean) => {
    const times = timeTexts(details, day, { short });
    return [times.out, times.in].filter(Boolean).join(" · ");
  };
  const guestsLine = [guests, details.notes].filter(Boolean).join(" · ");
  const isSameDay = isSameDayCheckIn(job, day);
  // Clipped only at the side: letters like "g" are a little lower than the line.
  const line =
    "block h-2.5 overflow-x-clip text-ellipsis whitespace-nowrap text-[10px] leading-[10px]";
  return (
    <div
      title={[isSameDay && "Same-day check-in", timesLine(false), guestsLine]
        .filter(Boolean)
        .join("\n")}
      className="-mr-1.5"
    >
      <p className={cn(line, "font-semibold text-slate-900")}>
        {isRemoved ? (
          <span className="rounded-sm bg-slate-200">
            No longer in Krossbooking
          </span>
        ) : isSameDay ? (
          <>
            <span className="rounded-sm bg-alarm-700 px-[3px] text-white">
              Same-day
            </span>{" "}
            {sameDayTimes(details)}
          </>
        ) : (
          timesLine(true)
        )}
      </p>
      {problem && details.guests ? (
        <p className={cn(line, "flex font-bold text-alarm-800")}>
          <span className="flex items-center gap-0.5 rounded-sm bg-alarm-200 pr-1">
            <AlertTriangle className="h-2.5 w-2.5 shrink-0" aria-hidden />
            {bedProblemText(problem, details.guests, sleeps(job))}
          </span>
        </p>
      ) : (
        <p className={cn(line, "text-slate-800")}>{guestsLine}</p>
      )}
    </div>
  );
}

function Fact({ label, children }: { label: string; children: string }) {
  return (
    <div className="flex gap-2">
      <dt className="w-24 shrink-0">{label}</dt>
      <dd className="min-w-0 whitespace-pre-line break-words font-semibold">
        {children}
      </dd>
    </div>
  );
}

/** Everything Krossbooking says about a job, for the "Day details" window. */
export function KrossbookingFacts({
  details,
  plannedFor,
  isRemoved,
}: {
  details: KrossbookingDetails;
  /** "23 Dec" when the cleaners come on another day. */
  plannedFor: string;
  isRemoved: boolean;
}) {
  const { check_in_date, guests, guests_leaving, check_out, beds_type, notes } =
    details;
  return (
    <section
      aria-label="From Krossbooking"
      className="rounded-lg border border-kross-200 bg-kross-50 p-3 text-sm text-slate-900"
    >
      <h3 className="mb-1 font-bold text-kross-800">From Krossbooking</h3>
      {isRemoved ? (
        <p className="mb-1 font-semibold">
          This cleaning is no longer in Krossbooking. It stays here because a
          cleaner was assigned.
        </p>
      ) : null}
      <dl className="space-y-1">
        <Fact label="Check-out">{check_out || "Time not given"}</Fact>
        {guests_leaving ? (
          <Fact label="Leaving">{guestsText(guests_leaving)}</Fact>
        ) : null}
        <Fact label="Next guests">
          {check_in_date
            ? arrivalText(details)
            : details.next_unknown
              ? "Not known yet"
              : "Nobody booked yet"}
        </Fact>
        {guests === null ? null : <Fact label="Guests">{String(guests)}</Fact>}
        {beds_type ? <Fact label="Beds">{beds_type}</Fact> : null}
        {notes ? <Fact label="Note">{notes}</Fact> : null}
        {plannedFor ? (
          <Fact label="Cleaning">{`Planned for ${plannedFor}`}</Fact>
        ) : null}
      </dl>
    </section>
  );
}
