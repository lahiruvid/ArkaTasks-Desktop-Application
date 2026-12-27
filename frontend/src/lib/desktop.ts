/**
 * The Windows desktop app (desktop/src-tauri). Every call to its Rust side is here, and in
 * `desktop-session.ts` when it needs Supabase. In a normal browser `isDesktopApp()` is false
 * and nothing below may be called.
 */

import { invoke, isTauri } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { UnreadDetail } from "@/types/database";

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

/** What is wrong with the details of a day. Its check-outs are all there. */
export type SyncWarning = "csv-failed" | "arrivals-differ" | "guests-differ";

/**
 * One room that guests leave, checked by the Rust side (krossbooking_departures.rs). Only
 * Krossbooking's list (CSV) has the address, the beds and the notes. They are empty for a room
 * that is on the cleaning page alone.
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
  unread: UnreadDetail[];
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
  warnings: SyncWarning[];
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

/** What became of the lists of these days: the last step of a sync, for the log. */
export type SaveOutcome =
  | {
      ok: {
        new_places: number;
        added: number;
        changed: number;
        removed: number;
      };
    }
  | { error: string };

export const reportSaved = (
  accountId: string,
  days: string[],
  outcome: SaveOutcome
) => invoke<void>("kb_saved", { accountId, days, outcome });

// ---------------------------------------------------------------- app

export const getAppInfo = () => invoke<AppInfo>("app_info");
export const restartApp = () => invoke<void>("app_restart");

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

// ---------------------------------------------------------------- log and Sentry

/** What the app was doing when something went wrong (`Activity` in telemetry.rs). */
export type Activity =
  | "screen"
  | "sign-in"
  | "supabase"
  | "heartbeat"
  | "data"
  | "pdf"
  | "backup"
  | "settings"
  | "replay";

/** Use `reportProblem`. */
export const sendProblem = (problem: {
  step: Activity;
  title: string;
  detail: string;
  /** How often it came again since it was last sent. */
  repeated: number;
}) => invoke<void>("report_problem", { problem });

/** What the recording of the screen needs. Null: Sentry is off. */
export const getReplaySettings = () =>
  invoke<{ dsn: string; release: string } | null>("replay_settings");

/** New issues link to this recording. */
export const tellReplay = (id: string) =>
  invoke<void>("replay_started", { id });

/** This page may not reach Sentry itself, so Rust passes the recording on. */
export const sendReplay = (recording: Uint8Array) =>
  invoke<void>("send_replay", recording);

/** Runs after every new issue in Sentry. */
export const onIssue = (handler: () => void) =>
  listen("sentry-issue", () => handler());

// ---------------------------------------------------------------- Google sign-in

/**
 * Where the browser must bring the answer: an address that only this computer can open, for
 * five minutes. Supabase Auth settings allow it.
 */
export const startSignIn = () => invoke<string>("start_sign_in");

/** The sign-in has ended. The browser tab tells the owner how. */
export const finishSignIn = (ok: boolean) =>
  invoke<void>("finish_sign_in", { ok });

export const takeAuthCallback = () =>
  invoke<{ code: string | null; error: string | null } | null>(
    "take_auth_callback"
  );

export const onAuthCallback = (handler: () => void) =>
  listen("auth-callback", () => handler());
