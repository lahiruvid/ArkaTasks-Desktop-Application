import { openSafe } from "../_shared/seal.ts";
import { needed, vapidKeys } from "../_shared/settings.ts";
import { answer } from "./answer.ts";

const settings = {
  supabaseUrl: needed("SUPABASE_URL"),
  safe: await openSafe(needed("PHONE_SEAL_KEY")),
  vapid: vapidKeys(),
};

Deno.serve((request) => answer(request, settings));
