"use client";

import { useEffect } from "react";
import { isDesktopApp } from "@/lib/desktop";
import { detailOf, reportProblem } from "@/lib/report-problem";

/** A screen that fails in a loop must not flood the log. */
const MOST_REPORTS = 20;

/** Where it happened. Without the first line, which repeats the message. */
const placeOf = (error: unknown): string =>
  error instanceof Error
    ? (error.stack ?? "")
        .split("\n")
        .filter((line) => /^\s*at /.test(line))
        .join("\n")
    : "";

function watchScreenErrors(): () => void {
  let reports = 0;
  const report = (error: unknown) => {
    if (reports++ < MOST_REPORTS)
      reportProblem(
        "screen",
        `Screen error: ${detailOf(error)}`,
        placeOf(error)
      );
  };
  const onError = (e: ErrorEvent) => report(e.error ?? e.message);
  const onRejection = (e: PromiseRejectionEvent) => report(e.reason);
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
  };
}

/** Desktop app only: errors of the screens, and the recording that shows how they came. */
export function DesktopReports() {
  useEffect(() => {
    if (!isDesktopApp()) return;
    void import("@/lib/replay")
      .then(({ startReplay }) => startReplay())
      .catch((e: unknown) =>
        reportProblem("replay", "Screen recording not started", e)
      );
    return watchScreenErrors();
  }, []);
  return null;
}
