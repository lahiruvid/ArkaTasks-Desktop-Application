"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import {
  getAppInfo,
  isDesktopApp,
  onUpdateStatus,
  reportScreenError,
  sendHeartbeat,
  type UpdateStatus,
} from "@/lib/desktop";
import { syncKrossbooking } from "@/lib/krossbooking-sync";

const HEARTBEAT_EVERY = 5 * 60_000;
const SYNC_EVERY = 6 * 60 * 60_000;

/** Desktop app only: regular sync, sign of life, and crash reports of the screens. */
function startDesktopJobs(): () => void {
  const beat = () => void sendHeartbeat().catch(() => undefined);
  // A failed sync is already in kb_accounts and sync_log, and shown in Settings.
  const sync = () => void syncKrossbooking().catch(() => undefined);
  beat();
  const timers = [
    window.setInterval(beat, HEARTBEAT_EVERY),
    window.setInterval(sync, SYNC_EVERY),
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

  useEffect(() => {
    if (!isDesktopApp()) return;
    let active = true;
    const stop = startDesktopJobs();
    void getAppInfo()
      .then((info) => active && setUpdate(info.update))
      .catch(() => undefined);
    const listening = onUpdateStatus((s) => active && setUpdate(s));
    return () => {
      active = false;
      stop();
      void listening.then((unlisten) => unlisten()).catch(() => undefined);
    };
  }, []);

  if (update?.state !== "installing") return null;
  return (
    <div
      role="status"
      className="flex items-center gap-2 border-b border-teal-200 bg-teal-50 px-4 py-3 text-sm font-medium text-teal-900"
    >
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
      Installing version {update.new_version}. The app restarts by itself.
    </div>
  );
}
