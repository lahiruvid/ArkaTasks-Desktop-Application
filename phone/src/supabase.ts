import {
  createClient,
  FunctionRegion,
  FunctionsHttpError,
} from "@supabase/supabase-js";
import type { Day, Problem } from "./day";

export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL as string,
  import.meta.env.VITE_SUPABASE_ANON_KEY as string,
  { auth: { flowType: "pkce", storageKey: "arkatasks-phone" } }
);

/** The database refused: this Google account is not the owner's. */
export class NoAccess extends Error {}

type Failure = { code?: string; message: string } | null;

/** Calls a function of the database. Only an admin gets an answer. */
export async function callDatabase<T>(
  name: string,
  args?: Record<string, unknown>
): Promise<T> {
  const { data, error } = (await supabase.rpc(name, args)) as {
    data: T;
    error: Failure;
  };
  if (!error) return data;
  // 42501: signed in, but no admin. PGRST301: the sign-in is not valid any more.
  if (error.code === "42501" || error.code === "PGRST301") throw new NoAccess();
  throw new Error(error.message);
}

/** Calls the function `phone`. Always in the EU, like the checks: Krossbooking is there. */
export async function callFunction<T>(
  action: string,
  values: Record<string, unknown> = {}
): Promise<T> {
  const { data, error } = await supabase.functions.invoke<T>("phone", {
    body: { action, ...values },
    region: FunctionRegion.EuCentral1,
  });
  if (error instanceof FunctionsHttpError) {
    const { status } = error.context as Response;
    throw new Error(`the server answered HTTP ${status}`);
  }
  if (error || !data) throw new Error("no connection");
  return data;
}

export const readDay = (): Promise<Day> => callDatabase("phone_day");

export const markSeen = (alertId: number): Promise<void> =>
  callDatabase("phone_alert_seen", { p_alert: alertId });

export type NewLogin = { address: string; username: string; password: string };

/** Nothing is saved when there is a problem. */
export type SavedLogin =
  | { problem: null; checkOuts: number }
  | { problem: Problem | "address"; detail: string };

/** Krossbooking has to accept it first. That can take a minute. */
export const saveLogin = (login: NewLogin): Promise<SavedLogin> =>
  callFunction("save-login", login);

export const removeLogin = (id: number): Promise<void> =>
  callDatabase("phone_login_remove", { p_login: id });

/**
 * Goes to Google and comes back to this page. The database then checks who it is. From the home
 * screen of an iPhone, Google opens in a window of its own: see `GoogleWindow`.
 */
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

/** Ends a sign-in with the code of Google's window. Only the app that began it has the other
 * half (PKCE), so the code is worth nothing to anybody else. */
export async function signInWithCode(code: string): Promise<void> {
  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) throw error;
}
