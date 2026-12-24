/**
 * Tells the log and Sentry that something went wrong (desktop app only: a browser has neither).
 * What the owner has to know, the screens tell him themselves.
 */

import { isDesktopApp, sendProblem, type Activity } from "@/lib/desktop";

/** A failure that comes again every minute is told only once in this time, with its count. */
const QUIET_FOR = 30 * 60_000;

const told = new Map<string, { at: number; repeated: number }>();

/** The words of any error, also of the plain objects that Supabase and Rust fail with. */
export function detailOf(error: unknown): string {
  if (typeof error === "string") return error;
  if (typeof error !== "object" || error === null) return String(error);
  const { name, code, message } = error as Record<string, unknown>;
  // Its message quotes the text that could not be read: that can be the owner's data.
  if (name === "SyntaxError") return name;
  const isPlain = name === undefined || name === "Error";
  return [isPlain ? "" : name, code, message].filter(Boolean).join(" ");
}

/** `title`: the same words every time, so that Sentry has one issue for it. */
export function reportProblem(
  step: Activity,
  title: string,
  error: unknown
): void {
  if (!isDesktopApp()) return;
  const key = `${step} ${title}`;
  const now = Date.now();
  const last = told.get(key);
  if (last && now - last.at < QUIET_FOR) {
    last.repeated += 1;
    return;
  }
  told.set(key, { at: now, repeated: 0 });
  sendProblem({
    step,
    title,
    detail: detailOf(error),
    repeated: last?.repeated ?? 0,
  }).catch((e: unknown) => console.error("could not report", title, e));
}

/** Runs `work`. When it fails, the problem is reported and goes on to the caller. */
export async function reporting<T>(
  step: Activity,
  title: string,
  work: () => Promise<T>
): Promise<T> {
  try {
    return await work();
  } catch (e) {
    reportProblem(step, title, e);
    throw e;
  }
}
