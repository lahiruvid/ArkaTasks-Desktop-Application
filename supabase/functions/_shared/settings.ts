/** What the functions get from Supabase and from the owner's developer (phone/setup.mjs). */

import type { VapidKeys } from "./push.ts";

export function needed(name: string): string {
  const value = Deno.env.get(name)?.trim();
  if (!value) throw new Error(`The secret ${name} is missing`);
  return value;
}

export const vapidKeys = (): VapidKeys => ({
  publicKey: needed("VAPID_PUBLIC_KEY"),
  privateKey: needed("VAPID_PRIVATE_KEY"),
  subject: needed("VAPID_SUBJECT"),
});

/** The public key of the project. It opens nothing by itself. */
export function publicApiKey(): string {
  const keys = JSON.parse(
    Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") || "{}",
  ) as Record<string, string>;
  return keys.default ?? Object.values(keys)[0] ?? needed("SUPABASE_ANON_KEY");
}
