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

/** The tick boxes of Krossbooking's cleaning page, by the names in its request. */
export type KrossbookingOptions = Record<
  "arr" | "dep" | "per" | "emp",
  boolean
>;

export type KrossbookingSettings = {
  /** Empty until the owner has entered it. */
  hotel_id: string;
  options: KrossbookingOptions;
};

/** One room of the list, checked by the Rust side (krossbooking_csv.rs). */
export type CleaningRow = {
  id: string;
  name: string;
  address: string;
  check_out: string;
  /** date: yyyy-MM-dd, time: HH:mm */
  check_in: { date: string; time: string | null } | null;
  guests: number | null;
  beds_type: string;
  notes: string;
};

export type CleaningList = {
  hotel_id: string;
  rows: CleaningRow[];
  /** Rows that could not be read. */
  skipped: number;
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

export const getKrossbookingSettings = () =>
  invoke<KrossbookingSettings>("kb_settings_get");

export const saveKrossbookingSettings = (
  hotelId: string,
  options: KrossbookingOptions
) => invoke<KrossbookingSettings>("kb_settings_save", { hotelId, options });

/** Opens Krossbooking's own login page, then reads the cleaning lists. */
export const connectKrossbooking = (today: string) =>
  invoke<CleaningList>("kb_connect", { today });

/** The cleaning lists of `today` (yyyy-MM-dd) and the day after. */
export const readCleaningLists = (today: string) =>
  invoke<CleaningList>("kb_sync", { today });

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
