/** What Supabase says about today (`phone_day` in supabase/schema.sql), in words for the owner. */

export type Cleaner = { name: string; color: string | null };

export type Place = {
  key: string;
  name: string;
  /** Both 0: not known. */
  singleBeds: number;
  doubleBeds: number;
  isCleaned: boolean;
  isKrossbooking: boolean;
  /** HH:mm. Null: Krossbooking does not give it. */
  checkOut: string | null;
  /** yyyy-MM-dd */
  checkInDate: string | null;
  checkInTime: string | null;
  guests: number | null;
  cleaners: Cleaner[];
  /** Its check-in was added today, and the owner has not pressed OK yet. */
  alertId: number | null;
};

export type Problem = "login" | "refused" | "blocked" | "no-answer" | "changed";

/** One Krossbooking login. Its password never comes back from the database. */
export type Login = {
  id: number;
  hotelId: string;
  /** What the owner calls it, or its ID */
  hotel: string;
  username: string;
  /** Why the last check failed. Null: it worked. */
  problem: Problem | null;
  /** For the developer */
  detail: string | null;
  /** The first check that failed */
  since: string | null;
  /** No more tries: until the password is typed again, or until tomorrow. */
  isStopped: boolean;
  /** When its page of today was read */
  readAt: string | null;
};

export type Day = {
  /** yyyy-MM-dd, in Italy */
  day: string;
  logins: Login[];
  places: Place[];
};

const ITALY = "Europe/Rome";
const NOT_GIVEN = "time not given";

const format = (options: Intl.DateTimeFormatOptions, timeZone = ITALY) =>
  new Intl.DateTimeFormat("en-GB", { ...options, timeZone });

const time = format({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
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

/** Red, on top */
export type NewPlace = Place & { alertId: number };

export type Groups = {
  added: NewPlace[];
  today: Place[];
  later: Place[];
};

/** By the next check-in: date, then time, then name. What is not known comes last. */
const order = ({ checkInDate, checkInTime, name }: Place): string =>
  [checkInDate || "~", checkInTime || "~", name].join(" ");

export function groups({ places, day }: Day): Groups {
  const sorted = [...places].sort((a, b) => (order(a) < order(b) ? -1 : 1));
  const isNew = (p: Place): p is NewPlace => p.alertId !== null;
  const isToday = (p: Place) => p.checkInDate === day;
  return {
    added: sorted.filter(isNew),
    today: sorted.filter((p) => isToday(p) && !isNew(p)),
    later: sorted.filter((p) => !isToday(p) && !isNew(p)),
  };
}

/** "14:15", with the day when that was not today: "29 Dec 18:45" */
export function momentText(moment: string, today: string): string {
  const at = new Date(moment);
  const isToday = isoDay.format(at) === today;
  return `${isToday ? "" : `${shortDay.format(at)} `}${time.format(at)}`;
}

/** "Updated 14:15": the newest page of all hotels. */
export function updatedText({ logins, day }: Day): string {
  const newest = logins
    .flatMap(({ readAt }) => readAt ?? [])
    .sort((a, b) => Date.parse(a) - Date.parse(b))
    .at(-1);
  return newest ? `Updated ${momentText(newest, day)}` : "Not updated yet";
}

/** The phone does not have to be told about a check that is a little late. */
const LATE_AFTER = 40 * 60_000;

/** Krossbooking is read every 15 minutes from 8:00 to 19:00. */
function isLate({ problem, readAt }: Login, now: Date): boolean {
  const clock = time.format(now);
  const isWorkingDay = clock >= "08:40" && clock < "19:00";
  const age = readAt ? now.getTime() - Date.parse(readAt) : Infinity;
  return isWorkingDay && !problem && age > LATE_AFTER;
}

/** Nothing is tried again before the owner has typed the password. */
export const needsPassword = ({ problem }: Login): boolean =>
  problem === "login" || problem === "refused";

/** What is wrong with a login, in words for the owner. Null: all is well. */
export function loginProblem(
  login: Login,
  today: string,
  now = new Date()
): string | null {
  const since = login.since ? ` since ${momentText(login.since, today)}` : "";
  switch (login.problem) {
    case "login":
      return "The password does not work. Type it again.";
    case "refused":
      return "Krossbooking does not accept this login now. Log in there yourself: it may want a new password or a code. Then type the password here again.";
    case "blocked":
      return `Krossbooking does not let ArkaTasks in.${login.isStopped ? " It tries again tomorrow at 8:00." : ""}`;
    case "no-answer":
      return `Krossbooking has not answered${since}.`;
    case "changed":
      return `ArkaTasks cannot read Krossbooking${since}. Tell your developer.`;
    case null:
      return isLate(login, now)
        ? `No check since ${login.readAt ? momentText(login.readAt, today) : "this morning"}. Tell your developer.`
        : null;
  }
}
