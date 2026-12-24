/**
 * Google sign-in through Supabase Auth, for owners (admins) and employees alike.
 *
 * Order on every app start and after the Google redirect:
 *   1. Google verifies the user (Supabase Auth, Google provider). No passwords anywhere.
 *   2. public.my_access() checks the Supabase allowlist for that Google email.
 *      No row -> signed out again and refused.
 *   3. admin    -> the owner app (talks to Supabase directly, admin-only RLS).
 *      employee -> the Spring Boot backend checks the same JWT and returns the tiles.
 */

import { getAccessToken, getSupabaseClient } from "@/lib/supabase";
import {
  errorText,
  finishSignIn,
  isDesktopApp,
  startSignIn,
  takeAuthCallback,
} from "@/lib/desktop";
import { openSignInPage } from "@/lib/desktop-session";
import { reportProblem } from "@/lib/report-problem";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requestEmployeeHome } from "@/components/employee/employee-api";

export type EmployeeApartment = {
  apartmentId: string;
  name: string;
};

export type EmployeeHome = {
  employeeId: string;
  name: string;
  phone: string | null;
  /** Company WhatsApp that receives "I have cleaned this place" (Settings -> WhatsApp). */
  notifyWhatsapp: string | null;
  companyName: string | null;
  todayDate: string;
  tomorrowDate: string;
  today: EmployeeApartment[];
  tomorrow: EmployeeApartment[];
};

export type AuthSession =
  | { role: "admin"; email: string }
  | ({ role: "employee"; email: string } & EmployeeHome);

export type SignInIntent = "owner" | "employee";

export type ResolvedAuth =
  | { status: "unconfigured" }
  | { status: "signed-out" }
  | { status: "denied"; message: string }
  | { status: "error"; message: string }
  | { status: "ok"; session: AuthSession };

const INTENT_KEY = "arkatasks-signin-intent";
// Last confirmed role per Supabase user, so the owner app still opens offline.
// Holds no token: the Supabase session (with its JWT) stays in supabase-js storage.
const LAST_ACCESS_KEY = "arkatasks-last-access-v1";

let adminEmail: string | null = null;

/**
 * Starts the Google redirect. Returns an error message, or null on success: the page is
 * then leaving for Google, or (desktop app) the normal browser has opened.
 */
export async function signInWithGoogle(
  intent: SignInIntent
): Promise<string | null> {
  const supabase = await getSupabaseClient();
  if (!supabase) return "This app is not connected to Supabase yet.";
  try {
    sessionStorage.setItem(INTENT_KEY, intent);
  } catch {
    /* ignore */
  }
  if (isDesktopApp()) return signInFromDesktop(supabase);
  const { error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: `${window.location.origin}/`,
      queryParams: { prompt: "select_account" },
    },
  });
  return error ? error.message : null;
}

/** Google does not allow sign-in inside an app window, so use the normal browser. */
async function signInFromDesktop(
  supabase: SupabaseClient
): Promise<string | null> {
  const redirectTo = await startSignIn();
  try {
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo,
        skipBrowserRedirect: true,
        queryParams: { prompt: "select_account" },
      },
    });
    if (error) throw error;
    await openSignInPage(data.url);
    return null;
  } catch (e) {
    reportProblem("sign-in", "Google sign-in: not started", e);
    // Nobody will come to that address.
    await finishSignIn(false);
    return errorText(e);
  }
}

/**
 * Desktop app: takes the answer that the browser has brought, and trades its code for a
 * session. "none" when there is no answer.
 */
export async function finishDesktopSignIn(): Promise<"none" | "ok" | "failed"> {
  const callback = await takeAuthCallback();
  if (!callback) return "none";
  const supabase = await getSupabaseClient();
  if (!callback.code || !supabase) {
    reportProblem("sign-in", "Google sign-in: not finished", callback.error);
    return "failed";
  }
  const { error } = await supabase.auth.exchangeCodeForSession(callback.code);
  if (!error) return "ok";
  reportProblem("sign-in", "Google sign-in: code not accepted", error);
  return "failed";
}

export async function signOut(): Promise<void> {
  adminEmail = null;
  try {
    localStorage.removeItem(LAST_ACCESS_KEY);
  } catch {
    /* ignore */
  }
  const supabase = await getSupabaseClient();
  if (!supabase) return;
  try {
    await supabase.auth.signOut({ scope: "local" });
  } catch (e) {
    // The owner is signed out on this device all the same.
    reportProblem("sign-in", "Sign-out: session not ended", e);
  }
}

/** Email of the signed-in admin (owner), or null. */
export function currentAdminEmail(): string | null {
  return adminEmail;
}

/**
 * Confirms a sensitive owner action by retyping the signed-in Google email.
 * Replaces the old password prompt: nothing secret is stored or compared.
 */
export function confirmAdminEmail(typed: string): boolean {
  const email = currentAdminEmail();
  return !!email && typed.trim().toLowerCase() === email;
}

function readIntent(): SignInIntent | null {
  try {
    const value = sessionStorage.getItem(INTENT_KEY);
    return value === "owner" || value === "employee" ? value : null;
  } catch {
    return null;
  }
}

function clearOAuthParams() {
  try {
    const url = new URL(window.location.href);
    let changed = false;
    for (const key of [
      "code",
      "error",
      "error_code",
      "error_description",
      "state",
    ]) {
      if (url.searchParams.has(key)) {
        url.searchParams.delete(key);
        changed = true;
      }
    }
    if (url.hash.includes("access_token") || url.hash.includes("error")) {
      url.hash = "";
      changed = true;
    }
    if (changed) window.history.replaceState(null, "", url.toString());
  } catch {
    /* ignore */
  }
}

function rememberAccess(userId: string, role: "admin", email: string) {
  try {
    localStorage.setItem(
      LAST_ACCESS_KEY,
      JSON.stringify({ userId, role, email })
    );
  } catch {
    /* ignore */
  }
}

function rememberedAdmin(userId: string): string | null {
  try {
    const raw = localStorage.getItem(LAST_ACCESS_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as {
      userId?: string;
      role?: string;
      email?: string;
    };
    return parsed.userId === userId && parsed.role === "admin" && parsed.email
      ? parsed.email
      : null;
  } catch {
    return null;
  }
}

function isNetworkError(message: string): boolean {
  return /fetch|network|load failed|timeout/i.test(message);
}

/** Works out who is signed in and what they may see. */
export async function resolveAuth(): Promise<ResolvedAuth> {
  const supabase = await getSupabaseClient();
  if (!supabase) return { status: "unconfigured" };

  const urlError = new URLSearchParams(window.location.search).get(
    "error_description"
  );
  const { data, error: sessionError } = await supabase.auth.getSession();
  clearOAuthParams();
  const session = data.session;
  if (!session) {
    if (sessionError || urlError) {
      return {
        status: "error",
        message: urlError || sessionError?.message || "Google sign-in failed.",
      };
    }
    return { status: "signed-out" };
  }

  const intent = readIntent();
  const { data: rows, error } = await supabase.rpc("my_access");
  if (error) {
    const offlineAdmin = isNetworkError(error.message)
      ? rememberedAdmin(session.user.id)
      : null;
    if (offlineAdmin) {
      adminEmail = offlineAdmin;
      return { status: "ok", session: { role: "admin", email: offlineAdmin } };
    }
    return {
      status: "error",
      message: error.message || "Could not check your access.",
    };
  }
  const access = (Array.isArray(rows) ? rows[0] : rows) as
    { email: string; role: string; employee_id: string | null } | undefined;

  if (!access) {
    const email = session.user.email ?? "This Google account";
    reportProblem("sign-in", "Google sign-in: not on the access list", "");
    await signOut();
    return {
      status: "denied",
      message: `${email} is not on the ArkaTasks access list. Ask the owner to add it${
        intent === "employee" ? " in Employees (Gmail field)" : ""
      }.`,
    };
  }

  if (access.role === "admin") {
    adminEmail = access.email;
    rememberAccess(session.user.id, "admin", access.email);
    return { status: "ok", session: { role: "admin", email: access.email } };
  }

  try {
    const home = await requestEmployeeHome(session.access_token);
    return {
      status: "ok",
      session: { role: "employee", email: access.email, ...home },
    };
  } catch (e) {
    return {
      status: "error",
      message:
        e instanceof Error ? e.message : "Could not load your cleaning list.",
    };
  }
}

export { getAccessToken };
