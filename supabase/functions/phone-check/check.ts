/**
 * One check: reads the cleaning page of every hotel, and sends what is new to the owner's
 * phones. The database says what is due, compares the pages and gives out each alert once.
 */

import type { Room } from "../_shared/cleaning-page.ts";
import type { Database } from "../_shared/database.ts";
import {
  Krossbooking,
  KrossbookingError,
  type Problem,
} from "../_shared/krossbooking.ts";
import {
  deliver,
  type Message,
  type Phone,
  type VapidKeys,
} from "../_shared/push.ts";
import {
  openLogin,
  type SavedLogin,
  sealSession,
} from "../_shared/saved-login.ts";
import type { Safe } from "../_shared/seal.ts";

export type Settings = {
  database: Database;
  /** The database knows this function by it. */
  token: string;
  safe: Safe;
  vapid: VapidKeys;
};

type Due = {
  /** Today, and from the evening on also tomorrow: yyyy-MM-dd */
  days: string[];
  logins: (SavedLogin & { id: number })[];
};

export type Alert = { id: number; place: string; time: string | null };
export type BrokenLogin = {
  id: number;
  hotel: string;
  problem: Problem;
  /** HH:mm */
  since: string;
};
type News = {
  alerts: Alert[];
  logins: BrokenLogin[];
  phones: Phone[];
  unseen: number;
};

/** What it says at the end is for the log: numbers only. */
export async function check(settings: Settings): Promise<string> {
  const { database, token } = settings;
  const due = await database<Due | null>("phone_check_begin", {
    p_token: token,
  });
  if (!due) return "Nothing is due";
  const results = await Promise.allSettled(
    due.logins.map((login) => checkLogin(login, due.days, settings)),
  );
  const sent = await sendNews(settings);
  const lost = results.filter((r) => r.status === "rejected").length;
  if (lost > 0) throw new Error(`${lost} results could not be saved`);
  return `${due.logins.length} logins checked, ${sent} messages sent`;
}

const nameOf = (e: unknown) => e instanceof Error ? e.name : typeof e;

async function checkLogin(
  saved: Due["logins"][number],
  days: string[],
  { database, token, safe }: Settings,
) {
  const pages: { day: string; rooms: Room[] }[] = [];
  const notes: string[] = [];
  let problem: Problem | null = null;
  let session: string | null = null;
  try {
    const { login, session: before } = await openLogin(safe, saved);
    const visit = new Krossbooking(login, before);
    try {
      for (const day of days) {
        const { rooms, note } = await visit.readDay(day);
        pages.push({ day, rooms });
        if (note) notes.push(note);
      }
      // At every check? Then Krossbooking allows one person at a time for each login.
      if (before && visit.hasLoggedIn) notes.push("it had to log in again");
    } finally {
      session = await sealSession(safe, login, visit.session);
    }
  } catch (e) {
    const isKnown = e instanceof KrossbookingError;
    problem = isKnown ? e.problem : "changed";
    // The text of an unexpected error could have a name or a password in it.
    notes.push(isKnown ? e.message : `a mistake in ArkaTasks: ${nameOf(e)}`);
    console.error(`Login ${saved.id}: ${notes.at(-1)}`);
  }
  await database("phone_check_save", {
    p_token: token,
    p_login: saved.id,
    p_password: saved.password,
    p_session: problem === "login" ? null : session,
    // Today's page counts. Tomorrow's is read again at the next check.
    p_problem: pages.length > 0 ? null : problem,
    p_detail: notes.join("; ") || null,
    p_pages: pages,
  });
}

export const alertMessage = (
  { id, place, time }: Alert,
  unseen: number,
): Message => ({
  title: "🔴 New check-in today",
  body: time
    ? `${place}: guests come at ${time}.`
    : `${place}: guests come today. The time is not known.`,
  tag: `alert-${id}`,
  unseen,
});

const WHAT_IS_WRONG: Record<Problem, (since: string) => string> = {
  login: () => "The password does not work. Open ArkaTasks and type it again.",
  refused: () =>
    "Krossbooking does not accept the login now. Log in there yourself. Then type the password in ArkaTasks again.",
  blocked: () =>
    "Krossbooking does not let ArkaTasks in. It tries again tomorrow at 8:00.",
  "no-answer": (since) => `Krossbooking has not answered since ${since}.`,
  changed: (since) =>
    `ArkaTasks cannot read Krossbooking since ${since}. Tell your developer.`,
};

export const loginMessage = (
  { id, hotel, problem, since }: BrokenLogin,
  unseen: number,
): Message => ({
  title: `🔴 No alerts from ${hotel}`,
  body: WHAT_IS_WRONG[problem](since),
  tag: `login-${id}`,
  unseen,
});

async function sendNews({ database, token, vapid }: Settings): Promise<number> {
  const { alerts, logins, phones, unseen } = await database<News>(
    "phone_news_take",
    { p_token: token },
  );
  const gone = new Set<string>();
  /** One phone is enough: the others may be switched off for days. */
  const reaches = async (message: Message): Promise<boolean> => {
    const results = await Promise.all(phones.map(async (phone) => {
      if (gone.has(phone.endpoint)) return "gone";
      const result = await deliver(phone, message, vapid);
      if (result === "gone") gone.add(phone.endpoint);
      return result;
    }));
    return results.includes("sent");
  };
  const sentOf = async <T extends { id: number }>(
    all: T[],
    message: (one: T, unseen: number) => Message,
  ): Promise<number[]> => {
    const sent = [];
    for (const one of all) {
      if (await reaches(message(one, unseen))) sent.push(one.id);
    }
    return sent;
  };
  const sentAlerts = await sentOf(alerts, alertMessage);
  const sentLogins = await sentOf(logins, loginMessage);
  if (sentAlerts.length + sentLogins.length + gone.size > 0) {
    await database("phone_news_done", {
      p_token: token,
      p_alerts: sentAlerts,
      p_logins: sentLogins,
      p_gone: [...gone],
    });
  }
  return sentAlerts.length + sentLogins.length;
}
