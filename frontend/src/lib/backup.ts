/**
 * Multi-layer backup: every change is snapshotted in IndexedDB.
 * Empty states never overwrite a "last good" full backup.
 *
 * A copy holds everything, so it gets big with the years. Nothing here opens all copies while
 * the owner works: their ids say when they were made.
 */
import { cleaningDay } from "@/lib/cleaning-day";
import { errorText } from "@/lib/desktop";
import { reportProblem } from "@/lib/report-problem";
import { saveFiles } from "@/lib/save-files";
import type { AppData } from "@/types/database";

const DB_NAME = "dclean_backups_v1";
const DB_VERSION = 1;
const STORE = "snapshots";
/** So many of the newest copies always stay. */
export const NEWEST_COPIES = 50;
/** Of the older ones the last copy of a day stays, for so many days. */
export const DAILY_COPIES = 90;
const LAST_GOOD_ID = "last_good";

export type BackupMeta = {
  id: string;
  createdAt: number;
  reason: string;
  summary: string;
  places: number;
  employees: number;
  jobs: number;
  contentScore: number;
};

export type BackupRecord = BackupMeta & {
  payload: AppData;
};

function contentScore(data: AppData): number {
  return (
    (data.properties?.length ?? 0) +
    (data.employees?.length ?? 0) +
    (data.jobs?.length ?? 0)
  );
}

export function summarizeData(data: AppData): string {
  const p = data.properties?.length ?? 0;
  const e = data.employees?.length ?? 0;
  const j = data.jobs?.length ?? 0;
  return `${p} places · ${e} employees · ${j} jobs`;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB not available"));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        const os = db.createObjectStore(STORE, { keyPath: "id" });
        os.createIndex("createdAt", "createdAt", { unique: false });
        os.createIndex("contentScore", "contentScore", { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IDB open failed"));
  });
}

function idbReq<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IDB request failed"));
  });
}

function idbTxDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error("IDB tx failed"));
    tx.onabort = () => reject(tx.error ?? new Error("IDB tx aborted"));
  });
}

const copyId = (madeAt: number): string =>
  `snap_${madeAt}_${Math.random().toString(36).slice(2, 8)}`;

const madeAt = (id: string): number =>
  Number(/^snap_(\d+)_/.exec(id)?.[1]) || 0;

/** The ids of the copies that nobody needs any more. */
export function copiesToDelete(ids: string[]): string[] {
  const days = new Set<string>();
  return ids
    .filter((id) => id !== LAST_GOOD_ID)
    .sort((a, b) => madeAt(b) - madeAt(a))
    .filter((id, index) => {
      const day = cleaningDay(new Date(madeAt(id)));
      const isLastOfDay = !days.has(day) && days.size < DAILY_COPIES;
      if (isLastOfDay) days.add(day);
      return index >= NEWEST_COPIES && !isLastOfDay;
    });
}

type Size = Pick<BackupMeta, "jobs" | "contentScore">;

/** How much the "last good" copy has. Null: not read yet since the app was opened. */
let lastGood: Size | null = null;
/** The newest copy as text. The upload of a change is no reason for a second one. */
let newestCopy = "";

async function readLastGood(db: IDBDatabase): Promise<Size> {
  try {
    const store = db.transaction(STORE, "readonly").objectStore(STORE);
    const good = (await idbReq(store.get(LAST_GOOD_ID))) as Size | undefined;
    if (good) return { jobs: good.jobs, contentScore: good.contentScore };
  } catch {
    // As if there was none: the next copy is the good one.
  }
  return { jobs: 0, contentScore: 0 };
}

export async function saveLocalBackup(
  data: AppData,
  reason: string
): Promise<void> {
  if (typeof window === "undefined") return;
  const text = JSON.stringify(data);
  if (text === newestCopy) return;
  newestCopy = text;
  try {
    const score = contentScore(data);
    const db = await openDb();
    // In a separate tx (avoid await mid-write tx)
    lastGood ??= await readLastGood(db);

    const now = Date.now();
    const record: BackupRecord = {
      id: copyId(now),
      createdAt: now,
      reason,
      summary: summarizeData(data),
      places: data.properties?.length ?? 0,
      employees: data.employees?.length ?? 0,
      jobs: data.jobs?.length ?? 0,
      contentScore: score,
      payload: data,
    };

    const tx = db.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    store.put(record);

    // Refresh last_good only when this snapshot is at least as rich
    const isGood =
      score > 0 &&
      (record.jobs > lastGood.jobs ||
        (record.jobs === lastGood.jobs && score >= lastGood.contentScore));
    if (isGood) {
      lastGood = { jobs: record.jobs, contentScore: score };
      store.put({
        ...record,
        id: LAST_GOOD_ID,
        reason: `last_good:${reason}`,
      });
    }

    await idbTxDone(tx);

    // Prune old snapshots (never delete last_good)
    await pruneSnapshots(db);
    db.close();
  } catch (e) {
    // The next try must not take this copy for a saved one.
    newestCopy = "";
    lastGood = null;
    reportProblem("backup", "Backup: copy on this computer not saved", e);
  }
}

async function pruneSnapshots(db: IDBDatabase) {
  const tx = db.transaction(STORE, "readwrite");
  const store = tx.objectStore(STORE);
  const ids = (await idbReq(store.getAllKeys())) as string[];
  for (const id of copiesToDelete(ids)) store.delete(id);
  await idbTxDone(tx);
}

/** One copy after the other, so that the window does not freeze and the memory stays free. */
function readMetas(db: IDBDatabase): Promise<BackupMeta[]> {
  const metas: BackupMeta[] = [];
  const cursor = db
    .transaction(STORE, "readonly")
    .objectStore(STORE)
    .openCursor();
  return new Promise((resolve, reject) => {
    cursor.onerror = () => reject(cursor.error ?? new Error("IDB read failed"));
    cursor.onsuccess = () => {
      const copy = cursor.result;
      if (!copy) return resolve(metas);
      const { payload: _p, ...meta } = copy.value as BackupRecord;
      metas.push(meta);
      copy.continue();
    };
  });
}

export async function listLocalBackups(): Promise<BackupMeta[]> {
  if (typeof window === "undefined") return [];
  try {
    const db = await openDb();
    const metas = await readMetas(db);
    db.close();
    return metas.sort((a, b) => {
      if (a.id === LAST_GOOD_ID) return -1;
      if (b.id === LAST_GOOD_ID) return 1;
      return b.createdAt - a.createdAt;
    });
  } catch {
    return [];
  }
}

export async function getLocalBackup(id: string): Promise<BackupRecord | null> {
  if (typeof window === "undefined") return null;
  try {
    const db = await openDb();
    const tx = db.transaction(STORE, "readonly");
    const row = (await idbReq(tx.objectStore(STORE).get(id))) as
      BackupRecord | undefined;
    db.close();
    return row ?? null;
  } catch {
    return null;
  }
}

export async function getLastGoodBackup(): Promise<BackupRecord | null> {
  return getLocalBackup(LAST_GOOD_ID);
}

export async function clearAllLocalBackups(seed?: AppData): Promise<void> {
  if (typeof window === "undefined") return;
  lastGood = null;
  newestCopy = "";
  try {
    const db = await openDb();
    const tx = db.transaction(STORE, "readwrite");
    const store = tx.objectStore(STORE);
    store.clear();
    if (seed && contentScore(seed) > 0) {
      const now = Date.now();
      const record: BackupRecord = {
        id: LAST_GOOD_ID,
        createdAt: now,
        reason: "last_good:post-test-purge",
        summary: summarizeData(seed),
        places: seed.properties?.length ?? 0,
        employees: seed.employees?.length ?? 0,
        jobs: seed.jobs?.length ?? 0,
        contentScore: contentScore(seed),
        payload: seed,
      };
      store.put(record);
    }
    await idbTxDone(tx);
    db.close();
  } catch {
    /* ignore */
  }
}

export type BackupSaved = { ok: true } | { ok: false; message: string };

/** Gives the owner his data as a file. Not ok: he cancelled, or it could not be written. */
export async function downloadDataJson(
  data: AppData,
  name = `dclean-backup-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}.json`
): Promise<BackupSaved> {
  const content = new Blob([JSON.stringify(data, null, 2)], {
    type: "application/json",
  });
  try {
    const { state } = await saveFiles([
      { name: name.replace(/\.json$/, ""), kind: "json", content },
    ]);
    return state === "cancelled"
      ? { ok: false, message: "No backup was saved." }
      : { ok: true };
  } catch (e) {
    return { ok: false, message: `The backup failed. ${errorText(e)}` };
  }
}
