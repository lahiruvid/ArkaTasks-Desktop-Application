/** What Krossbooking says about a job, in words for the owner. */

import { format } from "date-fns";
import { parseLocalDate } from "@/lib/utils";
import type { KrossbookingDetails } from "@/types/database";

/** "2026-12-27" -> "27 Dec" */
export const dayText = (day: string): string =>
  format(parseLocalDate(day), "d MMM");

export const guestsText = (guests: number): string =>
  `${guests} ${guests === 1 ? "guest" : "guests"}`;

/** "27 Dec 16:00", or "no date" when nobody is booked yet. */
export function arrivalText(details: KrossbookingDetails): string {
  const { check_in_date, check_in_time } = details;
  if (!check_in_date) return check_in_time ?? "no date";
  return [dayText(check_in_date), check_in_time].filter(Boolean).join(" ");
}

/** "27 Dec 16:00 · 6 guests" */
export function nextGuestsText(details: KrossbookingDetails): string {
  const guests = details.guests === null ? "" : guestsText(details.guests);
  if (!details.check_in_date) return guests || "No next guests yet";
  return [arrivalText(details), guests].filter(Boolean).join(" · ");
}
