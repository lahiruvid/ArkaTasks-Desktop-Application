/** What Krossbooking says about a job, in words for the owner. */

import { format } from "date-fns";
import { parseLocalDate } from "@/lib/utils";
import type { BedProblem } from "@/lib/job-day";
import type { KrossbookingDetails } from "@/types/database";

/** "2026-12-27" -> "27 Dec" */
export const dayText = (day: string): string =>
  format(parseLocalDate(day), "d MMM");

export const guestsText = (guests: number): string =>
  `${guests} ${guests === 1 ? "guest" : "guests"}`;

/** Neither the list nor the cleaning page says who comes next. */
export const NEXT_UNKNOWN = "Next guests not known yet";

/** "27 Dec 16:00", or "no date" when nobody is booked yet. */
export function arrivalText(details: KrossbookingDetails): string {
  const { check_in_date, check_in_time } = details;
  if (!check_in_date) return check_in_time ?? "no date";
  return [dayText(check_in_date), check_in_time].filter(Boolean).join(" ");
}

const NOT_GIVEN = "time not given";

/**
 * Check-out and next check-in, for example "Out 10:00" and "In 14:00". A check-in on a later
 * day has its date, so that nobody reads it as this day. `short`: then only the date.
 */
export function timeTexts(
  { check_out, check_in_date, check_in_time }: KrossbookingDetails,
  day: string,
  { short = false } = {}
): { out: string; in: string } {
  const out = `Out ${check_out || NOT_GIVEN}`;
  if (!check_in_date) return { out, in: "" };
  if (check_in_date !== day)
    return {
      out,
      in: ["In", dayText(check_in_date), short ? "" : check_in_time]
        .filter(Boolean)
        .join(" "),
    };
  return check_out || check_in_time
    ? { out, in: `In ${check_in_time ?? NOT_GIVEN}` }
    : { out: `Out and In: ${NOT_GIVEN}`, in: "" };
}

/**
 * For a cleaner, with the date in every line: "Same-day check-in: 27 Dec, 15:00". Null: nobody
 * is booked yet, or it is not known.
 */
export function checkInLine(
  { check_in_date, check_in_time }: KrossbookingDetails,
  day: string
): string | null {
  if (!check_in_date) return null;
  const date = dayText(check_in_date);
  return check_in_date === day
    ? `Same-day check-in: ${date}, ${check_in_time ?? NOT_GIVEN}`
    : `Check-in: ${[date, check_in_time].filter(Boolean).join(", ")}`;
}

/** Next to the label "Same-day": only the times that Krossbooking gives. */
export const sameDayTimes = ({
  check_out,
  check_in_time,
}: KrossbookingDetails): string =>
  [check_out && `Out ${check_out}`, check_in_time && `In ${check_in_time}`]
    .filter(Boolean)
    .join(" ") || "Time not given";

/** "6 guests: set beds" or "6 guests, beds for 5" */
export const bedProblemText = (
  problem: BedProblem,
  guests: number,
  bedsFor: number
): string =>
  problem === "not-set"
    ? `${guestsText(guests)}: set beds`
    : `${guestsText(guests)}, beds for ${bedsFor}`;
