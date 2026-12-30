/**
 * The timer of the database wakes this function every 15 minutes (supabase/phone_timer.sql).
 *
 * Anybody may call it, so a call has no rights: it brings nothing, gets no answer, and the
 * database lets a check happen only when one is due. The function itself is known to the
 * database by its token. No service_role key.
 */

import { databaseAt, DatabaseError } from "../_shared/database.ts";
import { openSafe } from "../_shared/seal.ts";
import { needed, publicApiKey, vapidKeys } from "../_shared/settings.ts";
import { check } from "./check.ts";

const settings = {
  database: databaseAt(needed("SUPABASE_URL"), { apikey: publicApiKey() }),
  token: needed("PHONE_CHECK_TOKEN"),
  safe: await openSafe(needed("PHONE_SEAL_KEY")),
  vapid: vapidKeys(),
};

Deno.serve(async (request) => {
  if (request.method !== "POST") return new Response(null, { status: 405 });
  try {
    console.log(await check(settings));
    return new Response(null, { status: 204 });
  } catch (e) {
    // A name and a status. Never a token, an address or a place.
    const isKnown = e instanceof DatabaseError;
    console.error(isKnown ? e.message : "The check did not finish");
    return new Response(null, { status: 500 });
  }
});
