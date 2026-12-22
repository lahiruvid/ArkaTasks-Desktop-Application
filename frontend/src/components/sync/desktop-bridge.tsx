"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Loader2 } from "lucide-react";
import {
  getAppInfo,
  isDesktopApp,
  onUpdateStatus,
  reportScreenError,
  sendHeartbeat,
  type UpdateStatus,
} from "@/lib/desktop";
import {
  KB_SYNC_EVENT,
  readSyncStatus,
  syncOncePerDay,
} from "@/lib/krossbooking-sync";

const HEARTBEAT_EVERY = 5 * 60_000;
/** For an app that stays open overnight. */
const NEW_DAY_CHECK_EVERY = 30 * 60_000;

/** Desktop app only: regular sync, sign of life, and crash reports of the screens. */
function startDesktopJobs(): () => void {
  const beat = () => void sendHeartbeat().catch(() => undefined);
  const sync = () =>
    void syncOncePerDay({ again: false }).catch(() => undefined);
  beat();
  const timers = [
    window.setInterval(beat, HEARTBEAT_EVERY),
    window.setInterval(sync, NEW_DAY_CHECK_EVERY),
  ];
  let reports = 0;
  const report = (message: string) => {
    // A screen that fails in a loop must not flood the log.
    if (reports++ < 20) void reportScreenError(message).catch(() => undefined);
  };
  const onError = (e: ErrorEvent) =>
    report(`${e.message} (${e.filename.split("/").pop()}:${e.lineno})`);
  const onRejection = (e: PromiseRejectionEvent) =>
    report(e.reason instanceof Error ? e.reason.message : "promise rejected");
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  return () => {
    timers.forEach((t) => window.clearInterval(t));
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
  };
}

export function DesktopBridge() {
  const [update, setUpdate] = useState<UpdateStatus | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  useEffect(() => {
    if (!isDesktopApp()) return;
    let active = true;
    const stop = startDesktopJobs();
    void getAppInfo()
      .then((info) => active && setUpdate(info.update))
      .catch(() => undefined);
    const listening = onUpdateStatus((s) => active && setUpdate(s));
    const showSyncError = () => setSyncError(readSyncStatus().error);
    showSyncError();
    window.addEventListener(KB_SYNC_EVENT, showSyncError);
    return () => {
      active = false;
      stop();
      window.removeEventListener(KB_SYNC_EVENT, showSyncError);
      void listening.then((unlisten) => unlisten()).catch(() => undefined);
    };
  }, []);

  return (
    <>
      {update?.state === "installing" ? (
        <div
          role="status"
          className="flex items-center gap-2 border-b border-teal-200 bg-teal-50 px-4 py-3 text-sm font-medium text-teal-900"
        >
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
          Installing version {update.new_version}. The app restarts by itself.
        </div>
      ) : null}
      {syncError ? (
        <div
          role="status"
          className="flex flex-wrap items-center gap-2 border-b border-amber-300 bg-amber-50 px-4 py-2 text-sm font-medium text-amber-950"
        >
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
          {syncError}
          <Link
            href="/settings#krossbooking"
            className="inline-flex min-h-9 items-center rounded font-semibold underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring coarse:min-h-11"
          >
            Open Krossbooking settings
          </Link>
        </div>
      ) : null}
    </>
  );
}
