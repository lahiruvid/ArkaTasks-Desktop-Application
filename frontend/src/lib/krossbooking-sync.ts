/** One Krossbooking sync, from the Krossbooking window to the owner's places and jobs. */

import { format } from "date-fns";
import { pullFromCloud } from "@/lib/cloud-sync";
import {
  connectKrossbooking,
  errorText,
  readCleaningLists,
  type CleaningList,
} from "@/lib/desktop";
import { applyCleaningList, type AppliedList } from "@/lib/krossbooking-places";

/** Fired after a sync, so the screens show the new status. */
export const KB_SYNC_EVENT = "arkatasks-kb-sync";
const STATUS_KEY = "arkatasks_krossbooking_sync";

export type SyncStatus = {
  /** Last sync that worked. Null: never connected on this computer. */
  goodAt: string | null;
  /** yyyy-MM-dd of the last try. */
  triedOn: string | null;
  /** Why the last try failed. */
  error: string | null;
};

const localDay = (date = new Date()) => format(date, "yyyy-MM-dd");

export function readSyncStatus(): SyncStatus {
  const none: SyncStatus = { goodAt: null, triedOn: null, error: null };
  try {
    const saved = localStorage.getItem(STATUS_KEY);
    return saved ? { ...none, ...(JSON.parse(saved) as SyncStatus) } : none;
  } catch {
    return none;
  }
}

function saveSyncStatus(status: SyncStatus) {
  try {
    localStorage.setItem(STATUS_KEY, JSON.stringify(status));
  } catch {
    // Only a status line. The places and jobs are saved on their own.
  }
  window.dispatchEvent(new Event(KB_SYNC_EVENT));
}

const count = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

/** For example "12 places read, 2 new. 3 new jobs, 1 changed." */
export function outcomeText(applied: AppliedList, skipped: number): string {
  const lines = [
    `${count(applied.places, "place")} read, ${applied.newPlaces} new.`,
    `${count(applied.newJobs, "new job")}, ${applied.changedJobs} changed.`,
  ];
  if (skipped > 0)
    lines.push(
      `${count(skipped, "row")} could not be read and ${skipped === 1 ? "was" : "were"} left out.`
    );
  return lines.join(" ");
}

async function save(list: CleaningList): Promise<string> {
  // The newest data first, so the list is never applied to an old copy.
  await pullFromCloud();
  const text = outcomeText(applyCleaningList(list), list.skipped);
  saveSyncStatus({
    goodAt: new Date().toISOString(),
    triedOn: localDay(),
    error: null,
  });
  return text;
}

/** Desktop app only. The owner logs in on Krossbooking's page, then the lists arrive. */
export async function connectAndSync(): Promise<string> {
  return save(await connectKrossbooking(localDay()));
}

/** Desktop app only. Uses the login that is there. */
export async function syncKrossbooking(): Promise<string> {
  try {
    return await save(await readCleaningLists(localDay()));
  } catch (e) {
    saveSyncStatus({
      ...readSyncStatus(),
      triedOn: localDay(),
      error: errorText(e),
    });
    throw e;
  }
}

/**
 * The sync of the day. Nothing before the first connection, and nothing after a sync that
 * worked today. `again`: also when a try failed earlier today, for a fresh app start.
 */
export async function syncOncePerDay({ again }: { again: boolean }) {
  const { goodAt, triedOn } = readSyncStatus();
  if (!goodAt || localDay(new Date(goodAt)) === localDay()) return;
  if (!again && triedOn === localDay()) return;
  await syncKrossbooking();
}
