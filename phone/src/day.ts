/** What Supabase says about today (`phone_day` in supabase/schema.sql), in words for the owner. */

export type Cleaner = { name: string; color: string | null };

export type Place = {
  jobId: string;
  name: string;
  singleBeds: number;
  doubleBeds: number;
  isCleaned: boolean;
  isKrossbooking: boolean;
  /** HH:mm. Empty or null: Krossbooking does not give it. */
  checkOut: string | null;
  /** yyyy-MM-dd */
  checkInDate: string | null;
  checkInTime: string | null;
  guests: number | null;
  cleaners: Cleaner[];
  /** Its check-in of today was added after the place was in the plan. Not seen yet. */
  isNew: boolean;
};

export type Day = {
  /** yyyy-MM-dd, in Italy */
  day: string;
  company: string | null;
  /** The last time a computer read Krossbooking */
  syncedAt: string | null;
  /** Krossbooking accounts that did not work then */
  failed: number;
  places: Place[];
};

const ITALY = "Europe/Rome";
const NOT_GIVEN = "time not given";

const format = (options: Intl.DateTimeFormatOptions, timeZone = ITALY) =>
  new Intl.DateTimeFormat("en-GB", { ...options, timeZone });

const time = format({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const hour = format({ hour: "2-digit", hourCycle: "h23" });
const shortDay = format({ day: "numeric", month: "short" });
const isoDay = new Intl.DateTimeFormat("en-CA", { timeZone: ITALY });

// A day without a time is the same day everywhere.
const ofDay = (day: string) => new Date(`${day}T12:00:00Z`);

/** "2026-12-30" -> "Wednesday 30 Dec" */
export const longDayText = (day: string): string =>
  format({ weekday: "long", day: "numeric", month: "short" })
    .format(ofDay(day))
    .replace(",", "");

/** "2026-12-31" -> "31 Dec" */
export const dayText = (day: string): string => shortDay.format(ofDay(day));

/** For example "Out 10:00" and "In 15:00". Another day has its date: "In 31 Dec 16:00". */
export function timeTexts(place: Place, today: string): [string, string] {
  const { checkOut, checkInDate, checkInTime } = place;
  const out = `Out ${checkOut || NOT_GIVEN}`;
  if (!checkInDate) return [out, "No next guests yet"];
  if (checkInDate !== today)
    return [
      out,
      ["In", dayText(checkInDate), checkInTime].filter(Boolean).join(" "),
    ];
  return [out, `In ${checkInTime || NOT_GIVEN}`];
}

export const guestsText = (guests: number): string =>
  `${guests} ${guests === 1 ? "guest" : "guests"}`;

export type Groups = {
  /** Red, on top */
  added: Place[];
  today: Place[];
  later: Place[];
};

/** By the next check-in: date, then time, then name. What is not known comes last. */
const order = ({ checkInDate, checkInTime, name }: Place): string =>
  [checkInDate || "~", checkInTime || "~", name].join(" ");

export function groups({ places, day }: Day): Groups {
  const sorted = [...places].sort((a, b) => (order(a) < order(b) ? -1 : 1));
  const isToday = (p: Place) => p.checkInDate === day;
  return {
    added: sorted.filter((p) => p.isNew),
    today: sorted.filter((p) => isToday(p) && !p.isNew),
    later: sorted.filter((p) => !isToday(p) && !p.isNew),
  };
}

/** "Updated 14:15", with the day when that was not today. */
export function updatedText({ syncedAt, day }: Day): string {
  if (!syncedAt) return "Not updated yet";
  const at = new Date(syncedAt);
  const isToday = isoDay.format(at) === day;
  return ["Updated", isToday ? "" : shortDay.format(at), time.format(at)]
    .filter(Boolean)
    .join(" ");
}

/** The computer reads Krossbooking every 15 minutes from 8:00 to 19:00. */
const LATE_AFTER = 40 * 60_000;

/** Why the page may not be up to date. Null: all is well. */
export function problemText(
  { syncedAt, failed }: Day,
  now = new Date()
): string | null {
  const hourNow = Number(hour.format(now));
  const isWorkingDay = hourNow >= 8 && hourNow < 19;
  const age = syncedAt ? now.getTime() - Date.parse(syncedAt) : Infinity;
  if (isWorkingDay && age > LATE_AFTER)
    return "No news from the computer. Check that it is on and that ArkaTasks is open.";
  if (failed > 0)
    return `${failed} Krossbooking ${failed === 1 ? "account does" : "accounts do"} not work. Open ArkaTasks on the computer.`;
  return null;
}
