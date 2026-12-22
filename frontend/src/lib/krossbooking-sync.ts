/** One Krossbooking sync, from the desktop app's Rust side to the Places list. */

import { pullFromCloud } from "@/lib/cloud-sync";
import {
  syncAccount,
  syncAllAccounts,
  type AccountSyncResult,
} from "@/lib/desktop";
import {
  refreshKrossbookingPlaces,
  type AppliedPlaces,
} from "@/lib/krossbooking-places";

/** Fired after a sync, so the Settings list shows the new status. */
export const KB_SYNC_EVENT = "arkatasks-kb-sync";

export type SyncOutcome = {
  accounts: AccountSyncResult[];
  /** Null when the pulled places could not be read back. */
  places: AppliedPlaces | null;
};

/** Desktop app only. Syncs one login, or every login that is switched on. */
export async function syncKrossbooking(
  accountId?: string
): Promise<SyncOutcome> {
  const accounts = accountId
    ? [await syncAccount(accountId)]
    : await syncAllAccounts();
  let places: AppliedPlaces | null = null;
  if (accounts.some((a) => a.ok)) {
    // The newest prices and names first, so applying the places never works on old data.
    await pullFromCloud();
    places = await refreshKrossbookingPlaces();
  }
  window.dispatchEvent(new Event(KB_SYNC_EVENT));
  return { accounts, places };
}

const count = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

/** For example "12 places found, 2 new, 1 renamed, 1 removed". */
export function outcomeText({ accounts, places }: SyncOutcome): string {
  if (accounts.length === 0) return "No Krossbooking login is switched on.";
  const good = accounts.filter((a) => a.ok);
  const sum = (key: "found" | "new" | "removed") =>
    good.reduce((total, a) => total + a[key], 0);
  const lines: string[] = [];
  if (good.length > 0) {
    lines.push(
      `${count(sum("found"), "place", "places")} found, ${sum("new")} new, ` +
        `${places?.renamed ?? 0} renamed, ${sum("removed")} removed.`
    );
    if (places === null) {
      lines.push("The Places list could not be updated. Tap Sync now again.");
    } else if (places.kept > 0) {
      lines.push(
        `${count(places.kept, "removed place", "removed places")} still in the schedule, so not archived.`
      );
    }
  }
  for (const a of accounts) {
    if (!a.ok) lines.push(`${a.label}: ${a.error ?? "Sync failed."}`);
  }
  return lines.join(" ");
}
