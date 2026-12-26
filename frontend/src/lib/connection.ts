/**
 * Whether Supabase answers. Without it the owner sees the plan that is saved on this computer.
 * He cannot change it then: nobody knows what is changed on another computer in the meantime.
 */

import { resolveCloudConfig } from "@/lib/cloud-config";

export type Disconnected = "no-internet" | "server-down";
export type Connection = "online" | Disconnected;

/** Longer than this, Supabase does not answer. */
const LONGEST_WAIT = 6_000;
const ASK_AGAIN_AFTER = 10_000;

let connection: Connection = "online";
/** Runs while the app is disconnected, until Supabase answers. */
let asking: Promise<void> | null = null;
let checking: Promise<void> | null = null;

const changeListeners = new Set<() => void>();
const answerListeners = new Set<() => void>();

function listen(listeners: Set<() => void>, listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export const getConnection = (): Connection => connection;
export const isOnline = (): boolean => connection === "online";

export const onConnectionChange = (listener: () => void) =>
  listen(changeListeners, listener);

/** Supabase answers again. The app is `online` once somebody has checked the access. */
export const onServerAnswer = (listener: () => void) =>
  listen(answerListeners, listener);

function setConnection(next: Connection) {
  if (next === connection) return;
  connection = next;
  changeListeners.forEach((listener) => listener());
}

/** The access of whoever is signed in is checked, so the app is connected. */
export const connected = () => setConnection("online");

/** At once, or when the app is connected again. */
export const untilOnline = (): Promise<void> =>
  new Promise((resolve) => {
    if (isOnline()) return resolve();
    const stop = onConnectionChange(() => {
      if (!isOnline()) return;
      stop();
      resolve();
    });
  });

/** Waits, but not longer than until the computer has a network again. */
export const pause = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    const end = () => {
      clearTimeout(timer);
      window.removeEventListener("online", end);
      resolve();
    };
    const timer = setTimeout(end, ms);
    window.addEventListener("online", end);
  });

/**
 * The server cannot answer now, whatever it was asked. 402: Supabase has stopped the project.
 * 429: too many requests.
 */
export const isServerDown = (status: number): boolean =>
  status >= 500 || status === 402 || status === 429;

/** Asks the database for a sign of life. Not a word in the log: it can ask all day. */
export async function askServer(): Promise<Connection> {
  const config = await resolveCloudConfig();
  if (!config) return "online";
  const signal = AbortSignal.timeout(LONGEST_WAIT);
  const ask = (init: RequestInit) =>
    fetch(`${config.supabaseUrl}/rest/v1/app_state?select=id&limit=1`, {
      ...init,
      cache: "no-store",
      signal,
    });
  try {
    // The database says no to somebody without a token. That is an answer too.
    const { status } = await ask({
      headers: { apikey: config.supabaseAnonKey },
    });
    return isServerDown(status) ? "server-down" : "online";
  } catch {
    // The error page of a broken server cannot be read here, only that there is one.
    return ask({ mode: "no-cors" }).then(
      () => "server-down",
      () => "no-internet"
    );
  }
}

async function askUntilAnswer(): Promise<void> {
  for (;;) {
    await pause(ASK_AGAIN_AFTER);
    const found = await askServer();
    if (found === "online") break;
    setConnection(found);
  }
  asking = null;
  answerListeners.forEach((listener) => listener());
}

/** From now on the plan is view only. Resolves when Supabase answers again. */
export function disconnected(reason: Disconnected): Promise<void> {
  setConnection(reason);
  asking ??= askUntilAnswer();
  return asking;
}

/** A request got no answer. That can happen once, so this asks again before the plan is locked. */
export function checkConnection(): Promise<void> {
  if (!isOnline()) return Promise.resolve();
  checking ??= askServer()
    .then((found) => {
      if (found !== "online") void disconnected(found);
    })
    .finally(() => {
      checking = null;
    });
  return checking;
}
