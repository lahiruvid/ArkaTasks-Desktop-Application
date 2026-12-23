"use client";

import { useEffect, useState } from "react";
import { LogIn, RefreshCw } from "lucide-react";
import { KrossbookingOptionsForm } from "@/components/settings/krossbooking-options-form";
import { Button } from "@/components/ui/button";
import { Notice, type NoticeTone } from "@/components/ui/notice";
import {
  errorText,
  getAppInfo,
  getKrossbookingSettings,
  isDesktopApp,
  onUpdateStatus,
  type AppInfo,
  type KrossbookingSettings as Saved,
  type UpdateStatus,
} from "@/lib/desktop";
import { isKrossbookingPlace } from "@/lib/krossbooking-places";
import {
  connectAndSync,
  KB_SYNC_EVENT,
  readSyncStatus,
  syncKrossbooking,
  type SyncStatus,
} from "@/lib/krossbooking-sync";
import { getAllProperties, SYNC_EVENT } from "@/lib/store";
import { cn } from "@/lib/utils";

function updateText({ state, last_check }: UpdateStatus): string {
  switch (state) {
    case "off":
      return "Automatic updates are not set up in this version.";
    case "checking":
      return "Checking for an update…";
    case "installing":
      return "Installing an update…";
    case "failed":
      return "The last update check did not work.";
    default:
      return last_check
        ? `Last update check: ${new Date(last_check).toLocaleString()}`
        : "No update check yet.";
  }
}

const krossbookingPlaces = () =>
  getAllProperties().filter((p) => isKrossbookingPlace(p) && !p.archived)
    .length;

/** On a phone or in a browser: where the sync runs. */
function InBrowser() {
  const [places, setPlaces] = useState(0);
  useEffect(() => {
    const count = () => setPlaces(krossbookingPlaces());
    count();
    window.addEventListener(SYNC_EVENT, count);
    return () => window.removeEventListener(SYNC_EVENT, count);
  }, []);
  return (
    <Notice tone="info">
      Krossbooking sync runs in the ArkaTasks desktop app on your computer. Its
      places and jobs show up here too: {places}{" "}
      {places === 1 ? "place" : "places"} from Krossbooking.
    </Notice>
  );
}

function InDesktopApp() {
  const [saved, setSaved] = useState<Saved | null>(null);
  const [status, setStatus] = useState<SyncStatus | null>(null);
  const [message, setMessage] = useState<{
    tone: NoticeTone;
    text: string;
  } | null>(null);
  const [running, setRunning] = useState<"connect" | "sync" | null>(null);
  const [info, setInfo] = useState<AppInfo | null>(null);

  useEffect(() => {
    void getKrossbookingSettings()
      .then(setSaved)
      .catch((e: unknown) => setMessage({ tone: "error", text: errorText(e) }));
    void getAppInfo()
      .then(setInfo)
      .catch(() => undefined);
    const showStatus = () => setStatus(readSyncStatus());
    showStatus();
    window.addEventListener(KB_SYNC_EVENT, showStatus);
    const listening = onUpdateStatus((update) =>
      setInfo((current) => current && { ...current, update })
    );
    return () => {
      window.removeEventListener(KB_SYNC_EVENT, showStatus);
      void listening.then((stop) => stop()).catch(() => undefined);
    };
  }, []);

  const run = async (what: "connect" | "sync") => {
    setRunning(what);
    setMessage(null);
    try {
      const text = await (what === "connect"
        ? connectAndSync()
        : syncKrossbooking());
      setMessage({ tone: "success", text });
    } catch (e) {
      setMessage({ tone: "error", text: errorText(e) });
    } finally {
      setRunning(null);
    }
  };

  const hasAddress = !!saved?.hotel_id;
  const connected = !!status?.goodAt;
  return (
    <>
      {running === "connect" ? (
        <Notice tone="info">
          Log in in the Krossbooking window. It closes by itself when the
          cleaning list has arrived. ArkaTasks never sees your password.
        </Notice>
      ) : null}
      {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
      {!message && status?.error ? (
        <Notice tone="error">{status.error}</Notice>
      ) : null}
      <p className="text-sm text-slate-700">
        {status?.goodAt
          ? `Last good sync: ${new Date(status.goodAt).toLocaleString()}. The app syncs once a day by itself.`
          : "Not connected yet. You log in once on Krossbooking's own page."}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant={connected && !status?.error ? "outline" : "default"}
          className="gap-2"
          disabled={!hasAddress || running !== null}
          onClick={() => void run("connect")}
        >
          <LogIn className="h-4 w-4" aria-hidden />
          {running === "connect"
            ? "Waiting for login…"
            : "Connect Krossbooking"}
        </Button>
        {connected ? (
          <Button
            type="button"
            variant={status?.error ? "outline" : "default"}
            className="gap-2"
            disabled={!hasAddress || running !== null}
            onClick={() => void run("sync")}
          >
            <RefreshCw
              className={cn("h-4 w-4", running === "sync" && "animate-spin")}
              aria-hidden
            />
            {running === "sync" ? "Syncing…" : "Sync now"}
          </Button>
        ) : null}
      </div>
      {saved ? (
        <KrossbookingOptionsForm saved={saved} onSaved={setSaved} />
      ) : null}
      {info ? (
        <p className="border-t pt-4 text-sm text-slate-600">
          ArkaTasks for Windows, version {info.version}.{" "}
          {updateText(info.update)}
        </p>
      ) : null}
    </>
  );
}

export function KrossbookingSettings() {
  const [desktop, setDesktop] = useState(false);
  useEffect(() => setDesktop(isDesktopApp()), []);
  return desktop ? <InDesktopApp /> : <InBrowser />;
}
