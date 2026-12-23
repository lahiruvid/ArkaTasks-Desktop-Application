/** The Krossbooking sync: account after account, into the owner's places and jobs. */

import { addDays, format } from "date-fns";
import { pullFromCloud } from "@/lib/cloud-sync";
import {
  connectKrossbooking,
  FIRST_ACCOUNT,
  getKrossbookingSettings,
  readCleaningLists,
  toSyncError,
  type CleaningList,
  type KrossbookingAccount,
  type SyncError,
} from "@/lib/desktop";
import {
  applyCleaningLists,
  type AppliedLists,
} from "@/lib/krossbooking-places";

/** Fired after every sync of an account, so the screens show the new status. */
export const KB_SYNC_EVENT = "arkatasks-kb-sync";
/** Fired when a sync has failed, to tell the owner at once. */
export const KB_FAILED_EVENT = "arkatasks-kb-failed";
const STATUS_KEY = "arkatasks_krossbooking_accounts";
/** Version 1.0.1: the status of its single account. */
const OLD_STATUS_KEY = "arkatasks_krossbooking_sync";

export type AccountStatus = {
  /** Last sync that worked. Null: never logged in on this computer. */
  goodAt: string | null;
  /** yyyy-MM-dd of the last try. */
  triedOn: string | null;
  /** Why the last try failed. Null: it worked. */
  error: SyncError | null;
  /** Rows in the last good list of a day, by yyyy-MM-dd. */
  rows: Record<string, number>;
};

const NO_STATUS: AccountStatus = {
  goodAt: null,
  triedOn: null,
  error: null,
  rows: {},
};

export const localDay = (date = new Date()) => format(date, "yyyy-MM-dd");

/** The two days of every sync. */
export const syncDays = (now = new Date()): string[] => [
  localDay(now),
  localDay(addDays(now, 1)),
];

type StatusById = Record<string, AccountStatus>;

function readOldStatus(): StatusById {
  const saved = localStorage.getItem(OLD_STATUS_KEY);
  if (!saved) return {};
  const old = JSON.parse(saved) as {
    goodAt?: string | null;
    triedOn?: string | null;
    error?: string | null;
  };
  return {
    [FIRST_ACCOUNT]: {
      ...NO_STATUS,
      goodAt: old.goodAt ?? null,
      triedOn: old.triedOn ?? null,
      error: old.error
        ? { login: old.error.includes("login"), message: old.error }
        : null,
    },
  };
}

export function readAllStatus(): StatusById {
  try {
    const saved = localStorage.getItem(STATUS_KEY);
    return saved ? (JSON.parse(saved) as StatusById) : readOldStatus();
  } catch {
    return {};
  }
}

export const readStatus = (accountId: string): AccountStatus => ({
  ...NO_STATUS,
  ...readAllStatus()[accountId],
});

function writeStatus(all: StatusById) {
  try {
    localStorage.setItem(STATUS_KEY, JSON.stringify(all));
  } catch {
    // Only a status line. The places and jobs are saved on their own.
  }
  window.dispatchEvent(new Event(KB_SYNC_EVENT));
}

export function forgetStatus(accountId: string) {
  const { [accountId]: _removed, ...others } = readAllStatus();
  writeStatus(others);
}

/** The days that have no list of today's sync, because it failed. */
export function missingDays(status: AccountStatus, now = new Date()): string[] {
  return status.error
    ? syncDays(now).filter((day) => status.rows[day] === undefined)
    : [];
}

/**
 * True when every account that was ever logged in has a good list for this day and all of
 * them are empty: Krossbooking really has nothing to clean.
 */
export function hasNoCleanings(day: string, all = readAllStatus()): boolean {
  const used = Object.values(all).filter((s) => s.goodAt);
  return used.length > 0 && used.every((s) => !s.error && s.rows[day] === 0);
}

const count = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

/** For example "12 places read, 2 new. 3 new jobs, 1 changed." */
export function outcomeText(applied: AppliedLists, skipped: number): string {
  const lines = [
    `${count(applied.places, "place")} read, ${applied.newPlaces} new.`,
    `${count(applied.added, "new job")}, ${applied.changed} changed.`,
  ];
  if (applied.moved > 0)
    lines.push(
      `${count(applied.moved, "older job")} moved to the day Krossbooking listed ${applied.moved === 1 ? "it" : "them"}.`
    );
  if (skipped > 0)
    lines.push(
      `${count(skipped, "row")} could not be read and ${skipped === 1 ? "was" : "were"} left out.`
    );
  return lines.join(" ");
}

async function save(accountId: string, lists: CleaningList[]): Promise<string> {
  // The newest data first, so the lists are never applied to an old copy.
  await pullFromCloud();
  const applied = applyCleaningLists(accountId, lists);
  const skipped = lists.reduce((n, list) => n + list.skipped, 0);
  writeStatus({
    ...readAllStatus(),
    [accountId]: {
      goodAt: new Date().toISOString(),
      triedOn: localDay(),
      error: null,
      rows: Object.fromEntries(lists.map((l) => [l.day, l.rows.length])),
    },
  });
  return outcomeText(applied, skipped);
}

let last: Promise<unknown> = Promise.resolve();
let waiting = 0;

export const isSyncRunning = () => waiting > 0;

/** There is one Krossbooking window, so the syncs wait for each other. */
async function oneAtATime<T>(run: () => Promise<T>): Promise<T> {
  waiting += 1;
  const mine = last.then(run, run);
  last = mine.catch(() => undefined);
  try {
    return await mine;
  } finally {
    waiting -= 1;
  }
}

/** The owner logs in on Krossbooking's page, then the lists arrive. */
export const connectAccount = (accountId: string): Promise<string> =>
  oneAtATime(async () =>
    save(accountId, await connectKrossbooking(accountId, localDay()))
  );

/** Uses the login that is there. A failure changes nothing but the status. */
async function syncOne(accountId: string): Promise<string> {
  try {
    return await save(
      accountId,
      await readCleaningLists(accountId, localDay())
    );
  } catch (e) {
    writeStatus({
      ...readAllStatus(),
      [accountId]: {
        ...readStatus(accountId),
        triedOn: localDay(),
        error: toSyncError(e),
      },
    });
    window.dispatchEvent(new Event(KB_FAILED_EVENT));
    throw e;
  }
}

export const syncAccount = (accountId: string): Promise<string> =>
  oneAtATime(() => syncOne(accountId));

export type AccountOutcome = {
  account: KrossbookingAccount;
  ok: boolean;
  text: string;
};

/** One account after the other. A failure of one does not stop the next one. */
export async function syncAccounts(
  accounts: KrossbookingAccount[]
): Promise<AccountOutcome[]> {
  const outcomes: AccountOutcome[] = [];
  for (const account of accounts) {
    try {
      const text = await syncAccount(account.id);
      outcomes.push({ account, ok: true, text });
    } catch (e) {
      outcomes.push({ account, ok: false, text: toSyncError(e).message });
    }
  }
  return outcomes;
}

/**
 * The sync of the day, for every account that was logged in before. `appStarted`: also
 * for an account that still fails, so the owner sees the warning again.
 */
export async function syncDueAccounts({
  appStarted,
}: {
  appStarted: boolean;
}): Promise<AccountOutcome[]> {
  const { accounts } = await getKrossbookingSettings();
  const today = localDay();
  const due = accounts.filter(({ id }) => {
    const { goodAt, triedOn, error } = readStatus(id);
    if (!goodAt) return false;
    if (appStarted && error) return true;
    const isDone = localDay(new Date(goodAt)) === today;
    return !isDone && (appStarted || triedOn !== today);
  });
  return syncAccounts(due);
}
