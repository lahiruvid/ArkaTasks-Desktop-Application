/**
 * What the website asks for and cannot do itself: the key for alerts, a first message, and
 * trying a Krossbooking login before it is saved.
 *
 * It has no rights of its own: every database call carries the caller's token, and the
 * database lets only an admin through. No service_role key.
 */

import { databaseAt, DatabaseError } from "../_shared/database.ts";
import {
  Krossbooking,
  KrossbookingError,
  type Problem,
  readHotelId,
} from "../_shared/krossbooking.ts";
import {
  deliver,
  isPushAddress,
  type Message,
  type Phone,
  type VapidKeys,
} from "../_shared/push.ts";
import { sealLogin } from "../_shared/saved-login.ts";
import type { Safe } from "../_shared/seal.ts";

export type Settings = { supabaseUrl: string; safe: Safe; vapid: VapidKeys };

/** The answer to `save-login`. Nothing is saved when there is a problem. */
export type Saved =
  | { problem: null; checkOuts: number }
  | { problem: Problem | "address"; detail: string };

const FIRST_MESSAGE: Message = {
  title: "Alerts are on",
  body: "You get a message when a check-in is added today.",
  tag: "first",
  unseen: 0,
};

const HEADERS = {
  // No cookies are used: without the admin's own token nothing happens.
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, apikey, content-type, x-client-info, x-region",
  "Access-Control-Allow-Methods": "POST",
  "Access-Control-Max-Age": "86400",
  "Cache-Control": "no-store",
};

const reply = (status: number, body: unknown) =>
  Response.json(body, { status, headers: HEADERS });

const isText = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.length > 0 && value.length <= max;

const isPhone = (value: unknown): value is Phone => {
  const { endpoint, p256dh, auth } = (value ?? {}) as Partial<Phone>;
  return isText(endpoint, 1000) && isText(p256dh, 100) && isText(auth, 40) &&
    isPushAddress(endpoint);
};

const italianDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Rome",
});

export async function answer(
  request: Request,
  { supabaseUrl, safe, vapid }: Settings,
): Promise<Response> {
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: HEADERS });
  }
  if (request.method !== "POST") return reply(405, { error: "POST only" });
  const database = databaseAt(supabaseUrl, {
    Authorization: request.headers.get("Authorization") ?? "",
    apikey: request.headers.get("apikey") ?? "",
  });

  /** Really logs in and reads today's page, so that a wrong password is seen at once. */
  const saveLogin = async (
    { address, username, password }: Record<string, unknown>,
  ): Promise<Saved | null> => {
    if (
      !isText(address, 200) || !isText(username, 200) ||
      !isText(password, 500) || !username.trim()
    ) return null;
    const hotelId = readHotelId(address);
    if (!hotelId) return { problem: "address", detail: "" };
    const login = { hotelId, username: username.trim(), password };
    const visit = new Krossbooking(login, null);
    const day = italianDay.format(new Date());
    try {
      const { rooms } = await visit.readDay(day);
      const sealed = await sealLogin(safe, login, visit.session);
      await database("phone_login_save", {
        p_hotel: hotelId,
        p_username: login.username,
        p_password: sealed.password,
        p_session: sealed.session,
        p_pages: [{ day, rooms }],
      });
      return { problem: null, checkOuts: rooms.length };
    } catch (e) {
      if (!(e instanceof KrossbookingError)) throw e;
      console.error(`New login: ${e.problem}, ${e.message}`);
      return { problem: e.problem, detail: e.message };
    }
  };

  try {
    if (!(await database<boolean>("is_admin"))) {
      return reply(403, { error: "Only an admin can do this" });
    }
    const body = (await request.json().catch(() => null) ?? {}) as
      & Record<string, unknown>
      & { action?: string };
    if (body.action === "key") {
      return reply(200, { publicKey: vapid.publicKey });
    }
    if (body.action === "test" && isPhone(body.phone)) {
      const result = await deliver(body.phone, FIRST_MESSAGE, vapid);
      return reply(result === "sent" ? 200 : 502, { result });
    }
    const saved = body.action === "save-login" ? await saveLogin(body) : null;
    return saved ? reply(200, saved) : reply(400, { error: "Unknown request" });
  } catch (e) {
    // A name and a status. Never a token, a password or a text of a page.
    const isKnown = e instanceof DatabaseError;
    console.error(isKnown ? e.message : "The request failed");
    return isKnown && e.isRefused
      ? reply(403, { error: "Only an admin can do this" })
      : reply(502, { error: "That did not work" });
  }
}
