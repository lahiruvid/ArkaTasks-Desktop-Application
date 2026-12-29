/**
 * The desktop app's part of the owner's phone page (`phone/`): when to sync with Krossbooking,
 * and telling Supabase about it. All of it is off until the page has an address, and nothing
 * here can make a sync fail.
 */

import { cleaningDay } from "@/lib/cleaning-day";
import { getCloudVersion, pullFromCloud, pushToCloud } from "@/lib/cloud-sync";
import { isDesktopApp } from "@/lib/desktop";
import { isListedOn } from "@/lib/job-day";
import { reportProblem } from "@/lib/report-problem";
import {
  flushPendingLocalWrite,
  getSettings,
  readStoreSnapshot,
} from "@/lib/store";
import { getSupabaseClient } from "@/lib/supabase";
import type { Job } from "@/types/database";

const SYNC_EVERY = 15 * 60_000;
/** The working day in Italy: from 8:00 until 19:00. */
const FIRST_HOUR = 8;
const LAST_HOUR = 19;

const hourInItaly = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Rome",
  hour: "2-digit",
  hourCycle: "h23",
});

const hourNow = (now: Date): number => Number(hourInItaly.format(now));

export const isWorkingDay = (now = new Date()): boolean =>
  hourNow(now) >= FIRST_HOUR && hourNow(now) < LAST_HOUR;

/** The sync of a new day runs at midnight. What it finds is sent with the first one at 8:00. */
const isNight = (): boolean => hourNow(new Date()) < FIRST_HOUR;

const hasPhonePage = (): boolean =>
  isDesktopApp() && !!getSettings().owner_phone_link;

/** Not before this moment. */
let nextSyncAt = 0;

/**
 * True when it is time for a sync. Two computers share the work: one that sees a fresh sync of
 * the other one waits, so Krossbooking is not read twice.
 */
export async function isSyncDue(now = Date.now()): Promise<boolean> {
  if (now < nextSyncAt || !hasPhonePage() || !isWorkingDay(new Date(now)))
    return false;
  nextSyncAt = now + SYNC_EVERY;
  const supabase = await getSupabaseClient();
  if (!supabase) return false;
  const { data, error } = await supabase.rpc("phone_last_sync");
  // Not known: rather one sync too many than one too few.
  const last = !error && typeof data === "string" ? Date.parse(data) : 0;
  const age = now - last;
  // Below 0: the clocks of the two computers differ.
  if (age < 0 || age >= SYNC_EVERY) return true;
  nextSyncAt = last + SYNC_EVERY;
  return false;
}

/**
 * Gets the newest data before a sync changes it. With a sync every 15 minutes, downloading all of
 * it each time would use up Supabase's free plan, so it first asks whether anything is new.
 */
export async function pullIfChanged(): Promise<void> {
  if (hasPhonePage() && getCloudVersion() > 0) {
    const supabase = await getSupabaseClient();
    const answer = await supabase
      ?.from("app_state")
      .select("updated_at")
      .eq("id", "main")
      .maybeSingle();
    const newest = Date.parse(String(answer?.data?.updated_at ?? ""));
    if (newest === getCloudVersion()) return;
  }
  await pullFromCloud();
}

const wait = (ms: number) =>
  new Promise((resolve) => window.setTimeout(resolve, ms));

/** The alerts are made from the data in Supabase, so it has to be there first. */
async function uploadNow(): Promise<boolean> {
  for (let tries = 0; tries < 5; tries++) {
    flushPendingLocalWrite();
    if (await pushToCloud(true)) return true;
    // Another upload or download is running.
    await wait(2_000);
  }
  return false;
}

export const isNewCheckIn = (job: Job, day: string): boolean =>
  !!job.krossbooking?.check_in_added_at &&
  job.krossbooking.check_in_date === day &&
  job.date === day &&
  job.status === "pending" &&
  isListedOn(job, day);

/**
 * After a sync: the time of it for the phone page, and the alerts for check-ins that are new
 * today. `worked`: at least one account did, otherwise the page keeps its old time. Supabase sends each of them once. One that did not get through is tried again after
 * the next sync.
 */
export async function tellPhonePage({
  worked,
  failedAccounts,
}: {
  worked: boolean;
  failedAccounts: number;
}): Promise<void> {
  if (!hasPhonePage()) return;
  // Any sync counts: the next one by the clock is 15 minutes later.
  nextSyncAt = Date.now() + SYNC_EVERY;
  try {
    const today = cleaningDay();
    if (!(await uploadNow())) return;
    const supabase = await getSupabaseClient();
    if (!supabase) return;
    // A failed request is reported by `reportingFetch`.
    if (worked)
      await supabase.rpc("phone_synced", { p_failed: failedAccounts });
    if (isNight()) return;
    if (readStoreSnapshot().jobs.some((job) => isNewCheckIn(job, today)))
      await supabase.functions.invoke("phone-alerts", {
        body: { action: "send" },
      });
  } catch (e) {
    reportProblem("supabase", "Phone page not told about a sync", e);
  }
}

/** For the tests. */
export function resetPhoneAlerts() {
  nextSyncAt = 0;
}
