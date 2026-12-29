import { createClient } from "@supabase/supabase-js";
import type { Day } from "./day";

export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL as string,
  import.meta.env.VITE_SUPABASE_ANON_KEY as string,
  { auth: { flowType: "pkce", storageKey: "arkatasks-phone" } }
);

/** The database refused: this Google account is not the owner's. */
export class NoAccess extends Error {}

type Failure = { code?: string; message: string } | null;

function check(error: Failure) {
  if (!error) return;
  // 42501: signed in, but no admin. PGRST301: the sign-in is not valid any more.
  if (error.code === "42501" || error.code === "PGRST301") throw new NoAccess();
  throw new Error(error.message);
}

export async function readDay(): Promise<Day> {
  const { data, error } = await supabase.rpc("phone_day");
  check(error);
  return data as Day;
}

export async function markSeen(jobId: string): Promise<void> {
  const { error } = await supabase.rpc("phone_alert_seen", { p_job: jobId });
  check(error);
}

/** Goes to Google and comes back to this page. The database then checks who it is. */
export async function signIn(): Promise<void> {
  const { error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: `${window.location.origin}/`,
      queryParams: { prompt: "select_account" },
    },
  });
  if (error) throw error;
}
