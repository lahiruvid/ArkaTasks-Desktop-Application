/**
 * The Windows desktop app (desktop/src-tauri). Every call to its Rust side is here.
 * In a normal browser `isDesktopApp()` is false and nothing below may be called.
 */

import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getAccessToken, resolveCloudConfig } from "@/lib/supabase";

export const isDesktopApp = (): boolean =>
  typeof window !== "undefined" && isTauri();

/** Id of the single account that version 1.0.1 had. */
export const FIRST_ACCOUNT = "first";

/** One Krossbooking login. The password is only ever on Krossbooking's own page. */
export type KrossbookingAccount = {
  id: string;
  /** The owner's own name for it, such as "City centre" */
  name: string;
  /** First part of its Krossbooking address */
  hotel_id: string;
};

export type KrossbookingSettings = {
  accounts: KrossbookingAccount[];
};

/**
 * One room that guests leave, checked by the Rust side (krossbooking_departures.rs). Only
 * Krossbooking's list (CSV) has the address, the times, the beds and the notes. They are empty
 * for a room that is on the cleaning page alone.
 */
export type CleaningRow = {
  /** Empty when the list does not have this room. */
  id: string;
  name: string;
  address: string;
  check_out: string;
  /** date: yyyy-MM-dd, time: HH:mm */
  check_in: { date: string; time: string | null } | null;
  guests: number | null;
  beds_type: string;
  /** The beds in `beds_type`, when that text is clear */
  beds: { single: number; double: number } | null;
  notes: string;
  /** Krossbooking's own number of the room. It never changes. */
  room_id: string;
  guests_leaving: number | null;
  /** The next guests arrive on the same day. */
  same_day: boolean;
  /** The list has this room too. */
  is_listed: boolean;
  /** False: Krossbooking does not say who comes next. Not the same as "nobody". */
  next_known: boolean;
};

/** What Krossbooking wants cleaned on one day. */
export type CleaningList = {
  /** yyyy-MM-dd */
  day: string;
  rows: CleaningRow[];
  /** Rows that could not be read. */
  skipped: number;
  /** Rooms in Krossbooking's list that are not on its cleaning page */
  not_found: string[];
};

/** The list of one day, or why only this day has none. */
export type DayReply = CleaningList | { day: string; error: SyncError };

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

/** Why a Krossbooking sync failed. `login`: logging in again is the way out. */
export type SyncError = { login: boolean; message: string };

const isSyncError = (e: unknown): e is SyncError =>
  typeof e === "object" && e !== null && "login" in e && "message" in e;

export const toSyncError = (e: unknown): SyncError =>
  isSyncError(e)
    ? { login: e.login, message: e.message }
    : { login: false, message: errorText(e) };

/** Rust commands fail with a sentence for the owner. */
export const errorText = (e: unknown): string =>
  typeof e === "string"
    ? e
    : e instanceof Error || isSyncError(e)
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

/** Adds an account, or changes the one with this id. */
export const saveKrossbookingAccount = (
  id: string | null,
  account: { name: string; address: string }
) => invoke<KrossbookingSettings>("kb_account_save", { id, account });

/** Forgets the account and its login. Its places and jobs stay. */
export const removeKrossbookingAccount = (id: string) =>
  invoke<KrossbookingSettings>("kb_account_remove", { id });

/** Opens Krossbooking's own login page, then reads the cleaning lists. */
export const connectKrossbooking = (accountId: string, today: string) =>
  invoke<DayReply[]>("kb_connect", { accountId, today });

/** The cleaning lists of `today` (yyyy-MM-dd) and the day after. */
export const readCleaningLists = (accountId: string, today: string) =>
  invoke<DayReply[]>("kb_sync", { accountId, today });

// ---------------------------------------------------------------- app

export const sendHeartbeat = () => invokeSignedIn<void>("heartbeat");
export const getAppInfo = () => invoke<AppInfo>("app_info");
export const restartApp = () => invoke<void>("app_restart");
export const reportScreenError = (message: string) =>
  invoke<void>("report_ui_error", { message });

/** Asks where to save the files. Null: the owner cancelled. `content` is base64. */
export const saveFilesWithDialog = (
  files: { name: string; kind: string; content: string }[]
) =>
  invoke<{ file: string | null; folder: string } | null>("save_files", {
    files,
  });

/** Opens the file or folder that was saved last. */
export const openSaved = () => invoke<void>("open_saved");

export const getDesktopConnection = () =>
  invoke<DesktopConnection>("connection_get");

/** True when the values changed and the app must restart to use them. */
export const saveDesktopConnection = (updateUrl: string, sentryDsn: string) =>
  invoke<boolean>("connection_save", { updateUrl, sentryDsn });

export const onUpdateStatus = (handler: (status: UpdateStatus) => void) =>
  listen<UpdateStatus>("update-status", (event) => handler(event.payload));

// ---------------------------------------------------------------- Google sign-in

/**
 * Where the browser must bring the answer: an address that only this computer can open, for
 * five minutes. Supabase Auth settings allow it.
 */
export const startSignIn = () => invoke<string>("start_sign_in");

/** The sign-in has ended. The browser tab tells the owner how. */
export const finishSignIn = (ok: boolean) =>
  invoke<void>("finish_sign_in", { ok });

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
