/**
 * The Windows desktop app (desktop/src-tauri). Every call to its Rust side is here.
 * In a normal browser `isDesktopApp()` is false and nothing below may be called.
 */

import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getAccessToken, resolveCloudConfig } from "@/lib/supabase";

export const isDesktopApp = (): boolean =>
  typeof window !== "undefined" && isTauri();

/** Where Google sign-in sends the browser back to. Allowed in Supabase Auth settings. */
export const DESKTOP_REDIRECT = "arkatasks://auth-callback";

export type AccountSyncResult = {
  account_id: string;
  label: string;
  ok: boolean;
  found: number;
  new: number;
  removed: number;
  error: string | null;
};

export type UpdateStatus = {
  state:
    "not-checked" | "off" | "checking" | "up-to-date" | "installing" | "failed";
  new_version: string | null;
  last_check: number | null;
};

export type AppInfo = { version: string; update: UpdateStatus };

export type DesktopConnection = {
  update_url: string;
  default_update_url: string;
  sentry_dsn: string;
  has_default_sentry_dsn: boolean;
};

/** Rust commands fail with a sentence for the owner. */
export const errorText = (e: unknown): string =>
  typeof e === "string"
    ? e
    : e instanceof Error
      ? e.message
      : "Something went wrong.";

/** The Rust side uses the same Supabase project as this web view. */
async function shareConnection() {
  const config = await resolveCloudConfig();
  if (!config) throw new Error("This app is not connected to Supabase yet.");
  await invoke("connection_set_supabase", {
    url: config.supabaseUrl,
    key: config.supabaseAnonKey,
  });
}

/** Runs a command with the signed-in admin's current token. Rust never stores it. */
async function invokeSignedIn<T>(
  command: string,
  args: Record<string, unknown> = {}
): Promise<T> {
  await shareConnection();
  const accessToken = await getAccessToken();
  if (!accessToken) throw new Error("Sign in again.");
  return invoke<T>(command, { ...args, accessToken });
}

// ---------------------------------------------------------------- Krossbooking

/** Straight from the form to Windows Credential Manager. */
export const savePassword = (accountId: string, password: string) =>
  invoke<void>("kb_save_password", { accountId, password });

export const deletePassword = (accountId: string) =>
  invoke<void>("kb_delete_password", { accountId });

export const testLogin = (
  hotelId: string,
  username: string,
  password: string
) => invoke<void>("kb_test_login", { hotelId, username, password });

export const syncAllAccounts = () =>
  invokeSignedIn<AccountSyncResult[]>("kb_sync_all");

export const syncAccount = (accountId: string) =>
  invokeSignedIn<AccountSyncResult>("kb_sync_account", { accountId });

// ---------------------------------------------------------------- app

export const sendHeartbeat = () => invokeSignedIn<void>("heartbeat");
export const getAppInfo = () => invoke<AppInfo>("app_info");
export const restartApp = () => invoke<void>("app_restart");
export const reportScreenError = (message: string) =>
  invoke<void>("report_ui_error", { message });

export const getDesktopConnection = () =>
  invoke<DesktopConnection>("connection_get");

/** True when the values changed and the app must restart to use them. */
export const saveDesktopConnection = (updateUrl: string, sentryDsn: string) =>
  invoke<boolean>("connection_save", { updateUrl, sentryDsn });

export const onUpdateStatus = (handler: (status: UpdateStatus) => void) =>
  listen<UpdateStatus>("update-status", (event) => handler(event.payload));

// ---------------------------------------------------------------- Google sign-in

export async function openSignInPage(url: string) {
  await shareConnection();
  await invoke("open_sign_in", { url });
}

export const takeAuthCallback = () =>
  invoke<{ code: string | null; error: string | null } | null>(
    "take_auth_callback"
  );

export const onAuthCallback = (handler: () => void) =>
  listen("auth-callback", () => handler());
