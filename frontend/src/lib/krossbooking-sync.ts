/** The Krossbooking sync: account after account, into the owner's places and jobs. */

import { cleaningDay, shiftDay } from "@/lib/cleaning-day";
import {
  connectKrossbooking,
  FIRST_ACCOUNT,
  getKrossbookingSettings,
  readCleaningLists,
  reportSaved,
  toSyncError,
  type CleaningList,
  type DayReply,
  type KrossbookingAccount,
  type SaveOutcome,
  type SyncError,
} from "@/lib/desktop";
import { sourceOf, type ListSource } from "@/lib/krossbooking-hotels";
import { missingIn, type MissingDetails } from "@/lib/krossbooking-missing";
import { isSyncDue, pullIfChanged, tellPhonePage } from "@/lib/phone-alerts";
import {
  applyCleaningLists,
  type AppliedLists,
} from "@/lib/krossbooking-places";
import { detailOf } from "@/lib/report-problem";

/** Fired when a sync of an account starts and ends, so the screens show the new status. */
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
  /** The days that had no list in the last try. Missing: from version 1.0.2, all of them. */
  failedDays?: string[];
  /** Cleanings in the last good list of a day, by yyyy-MM-dd. */
  rows: Record<string, number>;
  /** Rooms of that list that got no job: they are not on Krossbooking's cleaning page. */
  notFound?: Record<string, string[]>;
  /** What that list did not have next to its check-outs. */
  missing?: Record<string, MissingDetails>;
};

const NO_STATUS: AccountStatus = {
  goodAt: null,
  triedOn: null,
  error: null,
  rows: {},
};

/** So many days keep their number of rows, for the Schedule of past days. */
const DAYS_TO_KEEP = 60;

/** The two days of every sync, in Italy. */
export const syncDays = (now = new Date()): string[] => {
  const today = cleaningDay(now);
  return [today, shiftDay(today, 1)];
};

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

const failedDaysOf = (status: AccountStatus, now = new Date()): string[] =>
  status.error ? (status.failedDays ?? syncDays(now)) : [];

/** The days that have no list at all, because the last sync failed. */
export const missingDays = (
  status: AccountStatus,
  now = new Date()
): string[] =>
  failedDaysOf(status, now).filter(
    (day) => syncDays(now).includes(day) && status.rows[day] === undefined
  );

/** What one account knows about one day. */
export type AccountDay = "has-cleanings" | "empty" | "failed" | "not-synced";

export function accountDay(status: AccountStatus, day: string): AccountDay {
  if (failedDaysOf(status).includes(day)) return "failed";
  const rows = status.rows[day];
  if (rows === undefined) return "not-synced";
  return rows === 0 ? "empty" : "has-cleanings";
}

/**
 * True when every account that was ever logged in has a good list for this day and all of
 * them are empty: Krossbooking really has nothing to clean.
 */
export function hasNoCleanings(day: string, all = readAllStatus()): boolean {
  const used = Object.values(all).filter((s) => s.goodAt);
  return used.length > 0 && used.every((s) => accountDay(s, day) === "empty");
}

const count = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

/** Why these rooms have no job, although they are in Krossbooking's list. */
export const notFoundText = (rooms: string[]): string =>
  `No job for ${rooms.join(", ")}: not found on the cleaning page`;

/** For example "Today: 5 jobs. Tomorrow: 7 jobs. 2 new places." */
export function outcomeText(
  applied: AppliedLists,
  lists: Pick<CleaningList, "skipped" | "not_found">[]
): string {
  const skipped = lists.reduce((n, list) => n + list.skipped, 0);
  const notFound = [...new Set(lists.flatMap((list) => list.not_found))];
  const [today, tomorrow] = syncDays();
  const names = { [today]: "Today", [tomorrow]: "Tomorrow" };
  const lines = Object.entries(applied.jobs)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([day, jobs]) => `${names[day] ?? day}: ${count(jobs, "job")}.`);
  if (applied.newPlaces > 0)
    lines.push(`${count(applied.newPlaces, "new place")}.`);
  if (applied.removed > 0)
    lines.push(
      `${count(applied.removed, "job")} with a cleaner ${applied.removed === 1 ? "is" : "are"} no longer in Krossbooking.`
    );
  if (applied.moved > 0)
    lines.push(
      `${count(applied.moved, "older job")} moved to the day Krossbooking listed ${applied.moved === 1 ? "it" : "them"}.`
    );
  if (notFound.length > 0) lines.push(`${notFoundText(notFound)}.`);
  if (skipped > 0)
    lines.push(
      `${count(skipped, "row")} could not be read and ${skipped === 1 ? "was" : "were"} left out.`
    );
  return lines.join(" ");
}

/** One day worked and the other one did not. What worked is saved. */
class DayFailed extends Error implements SyncError {
  constructor(
    readonly login: boolean,
    message: string
  ) {
    super(message);
  }
}

const isList = (reply: DayReply): reply is CleaningList => !("error" in reply);

/** The values of the days before, with the new ones, for the newest days only. */
const withDays = <T>(
  before: Record<string, T> | undefined,
  lists: CleaningList[],
  valueOf: (list: CleaningList) => T
): Record<string, T> =>
  Object.fromEntries(
    Object.entries({
      ...before,
      ...Object.fromEntries(lists.map((l) => [l.day, valueOf(l)])),
    })
      .sort(([a], [b]) => b.localeCompare(a))
      .slice(0, DAYS_TO_KEEP)
  );

/** The last step of a sync, with its own line in the log. Rust does the steps before it. */
async function saveJobs(
  source: ListSource,
  lists: CleaningList[]
): Promise<AppliedLists> {
  const tell = (outcome: SaveOutcome) =>
    void reportSaved(
      source.accountId,
      lists.map((list) => list.day),
      outcome
    );
  try {
    // The newest data first, so the lists are never applied to an old copy.
    await pullIfChanged();
    const applied = applyCleaningLists(source, lists);
    const { newPlaces: new_places, added, changed, removed } = applied;
    tell({ ok: { new_places, added, changed, removed } });
    return applied;
  } catch (e) {
    tell({ error: detailOf(e) });
    throw e;
  }
}

/**
 * Saves the days that arrived. A day that failed changes nothing but the status. `isKnown`: the
 * owner has already been told that this account fails.
 */
async function save(
  source: ListSource,
  replies: DayReply[],
  isKnown = false
): Promise<string> {
  const { accountId } = source;
  const lists = replies.filter(isList);
  const failures = replies.flatMap((r) => (isList(r) ? [] : [r]));
  const [failure] = failures;
  if (lists.length === 0 && failure) throw failure.error;
  const applied = await saveJobs(source, lists);
  const before = readStatus(accountId);
  writeStatus({
    ...readAllStatus(),
    [accountId]: {
      goodAt: new Date().toISOString(),
      triedOn: cleaningDay(),
      error: failure?.error ?? null,
      failedDays: failures.map((f) => f.day),
      rows: withDays(before.rows, lists, (l) => l.rows.length),
      notFound: withDays(before.notFound, lists, (l) => l.not_found),
      missing: withDays(before.missing, lists, missingIn),
    },
  });
  const text = outcomeText(applied, lists);
  if (!failure) return text;
  if (!isKnown) window.dispatchEvent(new Event(KB_FAILED_EVENT));
  const day = failure.day === syncDays()[0] ? "Today" : "Tomorrow";
  throw new DayFailed(
    failure.error.login,
    `${day}: ${failure.error.message} ${text}`
  );
}

let last: Promise<unknown> = Promise.resolve();

/** Accounts that are syncing now or wait for their turn. */
const running = new Set<string>();

export const isSyncing = (accountId: string): boolean => running.has(accountId);

const setRunning = (accountId: string, isRunning: boolean) => {
  if (isRunning) running.add(accountId);
  else running.delete(accountId);
  window.dispatchEvent(new Event(KB_SYNC_EVENT));
};

/** There is one Krossbooking window, so the syncs wait for each other. */
function oneAtATime<T>(accountId: string, run: () => Promise<T>): Promise<T> {
  setRunning(accountId, true);
  const mine = last.then(run).finally(() => setRunning(accountId, false));
  last = mine.catch(() => undefined);
  return mine;
}

/**
 * Reads the lists of an account and saves them. The hotel is known before the lists are read:
 * the owner can change the account in the meantime.
 */
async function syncWith(
  accountId: string,
  read: (accountId: string, today: string) => Promise<DayReply[]>,
  isKnown = false
): Promise<string> {
  const { accounts } = await getKrossbookingSettings();
  const source = sourceOf(accounts, accountId);
  return save(source, await read(accountId, cleaningDay()), isKnown);
}

/**
 * Uses the login that is there. A failure changes nothing but the status. `isRepeated`: by the
 * clock, so a failure that the owner already knows does not open the alert again.
 */
async function syncOne(
  accountId: string,
  { isRepeated = false } = {}
): Promise<string> {
  const isKnown = isRepeated && readStatus(accountId).error !== null;
  try {
    return await syncWith(accountId, readCleaningLists, isKnown);
  } catch (e) {
    // Its status is saved, together with the day that worked.
    if (e instanceof DayFailed) throw e;
    writeStatus({
      ...readAllStatus(),
      [accountId]: {
        ...readStatus(accountId),
        triedOn: cleaningDay(),
        error: toSyncError(e),
        failedDays: syncDays(),
      },
    });
    if (!isKnown) window.dispatchEvent(new Event(KB_FAILED_EVENT));
    throw e;
  }
}

/** Accounts that were logged in once and did not work the last time. */
const failedAccounts = (): number =>
  Object.values(readAllStatus()).filter((s) => s.goodAt && s.error).length;

/** Tells the phone page about the syncs that just ended. Never makes one of them fail. */
async function afterSync<T>(
  sync: Promise<T>,
  hasWorked: (result: T) => boolean = () => true
): Promise<T> {
  let worked = false;
  try {
    const result = await sync;
    worked = hasWorked(result);
    return result;
  } finally {
    void tellPhonePage({ worked, failedAccounts: failedAccounts() });
  }
}

/** The owner logs in on Krossbooking's page, then the lists arrive. */
export const connectAccount = (accountId: string): Promise<string> =>
  afterSync(
    oneAtATime(accountId, () => syncWith(accountId, connectKrossbooking))
  );

export const syncAccount = (accountId: string): Promise<string> =>
  afterSync(oneAtATime(accountId, () => syncOne(accountId)));

export type AccountOutcome = {
  account: KrossbookingAccount;
  ok: boolean;
  text: string;
};

/** One account after the other. A failure of one does not stop the next one. */
async function syncEach(
  accounts: KrossbookingAccount[],
  options?: { isRepeated: boolean }
): Promise<AccountOutcome[]> {
  const outcomes: AccountOutcome[] = [];
  for (const account of accounts) {
    try {
      const text = await oneAtATime(account.id, () =>
        syncOne(account.id, options)
      );
      outcomes.push({ account, ok: true, text });
    } catch (e) {
      outcomes.push({ account, ok: false, text: toSyncError(e).message });
    }
  }
  return outcomes;
}

const anyWorked = (outcomes: AccountOutcome[]): boolean =>
  outcomes.some(({ ok }) => ok);

export const syncAccounts = (
  accounts: KrossbookingAccount[]
): Promise<AccountOutcome[]> =>
  accounts.length === 0
    ? Promise.resolve([])
    : afterSync(syncEach(accounts), anyWorked);

/**
 * Syncs every account that was logged in before: each time the app opens, and once a day
 * while it stays open.
 */
export async function syncDueAccounts({
  appStarted,
}: {
  appStarted: boolean;
}): Promise<AccountOutcome[]> {
  const { accounts } = await getKrossbookingSettings();
  const today = cleaningDay();
  const due = accounts.filter(({ id }) => {
    const { goodAt, triedOn } = readStatus(id);
    if (!goodAt || isSyncing(id)) return false;
    const isDone = cleaningDay(new Date(goodAt)) === today;
    return appStarted || (!isDone && triedOn !== today);
  });
  return syncAccounts(due);
}

/**
 * For the alerts on the owner's phone: during the working day, every 15 minutes. An account
 * whose login failed waits for the owner, so that Krossbooking is not asked again and again.
 */
export async function syncForPhone(): Promise<void> {
  if (!(await isSyncDue())) return;
  const { accounts } = await getKrossbookingSettings();
  const ready = accounts.filter(({ id }) => {
    const { goodAt, error } = readStatus(id);
    return goodAt && !error?.login && !isSyncing(id);
  });
  if (ready.length === 0) return;
  await afterSync(syncEach(ready, { isRepeated: true }), anyWorked);
}
