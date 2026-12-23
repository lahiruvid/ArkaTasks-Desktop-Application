/**
 * The day of the cleanings, as yyyy-MM-dd. The company works in Italy, and Krossbooking's
 * lists are for days there, whatever clock the computer has.
 */

import { addDays, format } from "date-fns";
import { parseLocalDate } from "@/lib/utils";

const inItaly = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Rome",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

export const cleaningDay = (now = new Date()): string => inItaly.format(now);

/** Some days later, or earlier when `days` is negative. */
export const shiftDay = (day: string, days: number): string =>
  format(addDays(parseLocalDate(day), days), "yyyy-MM-dd");
