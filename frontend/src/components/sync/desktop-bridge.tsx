"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { KrossbookingFailedDialog } from "@/components/sync/krossbooking-failed-dialog";
import {
  getAppInfo,
  isDesktopApp,
  onUpdateStatus,
  type UpdateStatus,
} from "@/lib/desktop";
import { sendHeartbeat } from "@/lib/desktop-session";
import { syncDueAccounts, syncForPhone } from "@/lib/krossbooking-sync";
import { reportProblem } from "@/lib/report-problem";

const HEARTBEAT_EVERY = 5 * 60_000;
/** For an app that stays open overnight. */
const NEW_DAY_CHECK_EVERY = 30 * 60_000;
/** Only looks whether a sync is due. Often, so that a computer that slept is soon up to date. */
const PHONE_CHECK_EVERY = 60_000;

/** Desktop app only: the daily sync, the syncs for the owner's phone and the sign of life. */
function startDesktopJobs(): () => void {
  const beat = () =>
    void sendHeartbeat().catch((e: unknown) =>
      reportProblem("heartbeat", "Supabase: sign of life not saved", e)
    );
  const sync = () =>
    void syncDueAccounts({ appStarted: false }).catch((e: unknown) =>
      reportProblem("settings", "Krossbooking accounts not read", e)
    );
  const forPhone = () =>
    void syncForPhone().catch((e: unknown) =>
      reportProblem("settings", "Krossbooking accounts not read", e)
    );
  beat();
  const timers = [
    window.setInterval(beat, HEARTBEAT_EVERY),
    window.setInterval(sync, NEW_DAY_CHECK_EVERY),
    window.setInterval(forPhone, PHONE_CHECK_EVERY),
  ];
  return () => timers.forEach((t) => window.clearInterval(t));
}

export function DesktopBridge() {
  const [update, setUpdate] = useState<UpdateStatus | null>(null);

  useEffect(() => {
    if (!isDesktopApp()) return;
    let active = true;
    const stop = startDesktopJobs();
    void getAppInfo()
      .then((info) => active && setUpdate(info.update))
      .catch((e: unknown) =>
        reportProblem("settings", "App version not read", e)
      );
    const listening = onUpdateStatus((s) => active && setUpdate(s));
    return () => {
      active = false;
      stop();
      void listening.then((unlisten) => unlisten());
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
      <KrossbookingFailedDialog />
    </>
  );
}
