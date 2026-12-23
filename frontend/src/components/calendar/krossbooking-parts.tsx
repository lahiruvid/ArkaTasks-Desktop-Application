import { AlertTriangle } from "lucide-react";
import {
  arrivalText,
  guestsText,
  nextGuestsText,
} from "@/lib/krossbooking-texts";
import type { KrossbookingDetails } from "@/types/database";

/** Next to each other in one line; under each other when the window is as small as a phone. */
function TwoParts({
  first,
  between,
  second,
}: {
  first: string;
  between: string;
  second: string;
}) {
  return (
    <span className="min-w-0">
      <span className="block md:inline">{first}</span>
      {second ? (
        <>
          <span className="hidden md:inline">{between}</span>
          <span className="block md:inline">{second}</span>
        </>
      ) : null}
    </span>
  );
}

/** The second line of a Krossbooking row. One line only: there are up to 80 rows. */
export function NextGuestsLine({
  details,
  needsBeds,
}: {
  details: KrossbookingDetails;
  needsBeds: boolean;
}) {
  if (needsBeds && details.guests)
    return (
      <p className="flex w-fit items-center gap-1 whitespace-nowrap rounded bg-alarm-200 px-1 text-xs font-bold leading-[15px] text-alarm-800 md:px-1.5">
        <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden />
        <TwoParts
          first={guestsText(details.guests)}
          between=": "
          second="set beds"
        />
      </p>
    );
  const [arrival, guests = ""] = nextGuestsText(details).split(" · ");
  return (
    <p className="text-xs font-bold text-slate-900 md:truncate">
      <TwoParts first={arrival} between=" · " second={guests} />
    </p>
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
}: {
  details: KrossbookingDetails;
  /** "23 Dec" when the cleaners come on another day. */
  plannedFor: string;
}) {
  const { check_in_date, guests, check_out, beds_type, notes } = details;
  return (
    <section
      aria-label="From Krossbooking"
      className="rounded-lg border border-kross-200 bg-kross-50 p-3 text-sm text-slate-900"
    >
      <h3 className="mb-1 font-bold text-kross-800">From Krossbooking</h3>
      <dl className="space-y-1">
        <Fact label="Next guests">
          {check_in_date ? arrivalText(details) : "Nobody booked yet"}
        </Fact>
        {guests === null ? null : <Fact label="Guests">{String(guests)}</Fact>}
        {check_out ? <Fact label="Check-out">{check_out}</Fact> : null}
        {beds_type ? <Fact label="Beds">{beds_type}</Fact> : null}
        {notes ? <Fact label="Note">{notes}</Fact> : null}
        {plannedFor ? (
          <Fact label="Cleaning">{`Planned for ${plannedFor}`}</Fact>
        ) : null}
      </dl>
    </section>
  );
}
