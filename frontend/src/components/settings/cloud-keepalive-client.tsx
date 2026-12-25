"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { SettingsPart } from "@/components/settings/settings-section";
import {
  getKeepAliveStatus,
  KEEP_ALIVE_EVERY_MS,
  msUntilNextKeepAlive,
  PAUSE_AFTER_MS,
  pingCloudKeepAlive,
  type KeepAliveStatus,
} from "@/lib/cloud-keepalive";

function fmtWhen(ts: number | null) {
  if (!ts) return "Never";
  try {
    return new Date(ts).toLocaleString();
  } catch {
    return "Unknown";
  }
}

function fmtDuration(ms: number) {
  const days = Math.floor(ms / (24 * 60 * 60 * 1000));
  const hours = Math.floor((ms % (24 * 60 * 60 * 1000)) / (60 * 60 * 1000));
  if (days <= 0) return `${hours} hour(s)`;
  if (hours <= 0) return `${days} day(s)`;
  return `${days} day(s) ${hours} hour(s)`;
}

export function CloudKeepAliveClient() {
  const [status, setStatus] = useState<KeepAliveStatus>(getKeepAliveStatus);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const refresh = useCallback(() => {
    setStatus(getKeepAliveStatus());
    setNow(Date.now());
  }, []);

  useEffect(() => {
    refresh();
    const t = window.setInterval(refresh, 30_000);
    return () => window.clearInterval(t);
  }, [refresh]);

  const ping = async (force: boolean) => {
    setBusy(true);
    setMessage(null);
    const result = await pingCloudKeepAlive({ force });
    setStatus(result.status);
    setMessage(result.message);
    setNow(Date.now());
    setBusy(false);
  };

  const untilNext = msUntilNextKeepAlive(now);
  const due = untilNext <= 0;
  const pauseIn = status.lastOkAt
    ? Math.max(0, status.lastOkAt + PAUSE_AFTER_MS - now)
    : null;

  const rows: [string, React.ReactNode][] = [
    ["Last successful ping", fmtWhen(status.lastOkAt)],
    [
      "Last attempt",
      <>
        {fmtWhen(status.lastAttemptAt)}
        {status.lastError ? (
          <span className="text-amber-900"> ({status.lastError})</span>
        ) : null}
      </>,
    ],
    ["Successful pings", status.pingCount],
    [
      "Next automatic ping",
      status.lastOkAt
        ? due
          ? "Now, when the app opens"
          : `In ${fmtDuration(untilNext)}`
        : "On next app open",
    ],
  ];
  if (pauseIn != null) {
    rows.push([
      "Free plan pauses, if unused",
      pauseIn === 0
        ? "May pause soon. Tap Ping cloud now."
        : `In ${fmtDuration(pauseIn)}`,
    ]);
  }

  return (
    <SettingsPart
      title="Keep the cloud awake"
      help={
        <>
          Free Supabase projects pause after about {fmtDuration(PAUSE_AFTER_MS)}{" "}
          without use. The app sends a small request every{" "}
          {fmtDuration(KEEP_ALIVE_EVERY_MS)} when you open it. A pause does not
          delete data.
        </>
      }
    >
      <div>
        {status.lastOkAt && status.lastOk ? (
          <Badge variant="success">Working</Badge>
        ) : status.lastAttemptAt && !status.lastOk ? (
          <Badge variant="warning">Last ping failed</Badge>
        ) : (
          <Badge variant="secondary">Not pinged yet</Badge>
        )}
      </div>
      <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
        {rows.map(([label, value]) => (
          <div key={label} className="contents">
            <dt className="text-slate-600">{label}</dt>
            <dd className="mb-1 font-medium text-slate-900 sm:mb-0">{value}</dd>
          </div>
        ))}
      </dl>
      {message ? (
        <Notice
          tone={
            /fail|error|not connected|unavailable/i.test(message)
              ? "warning"
              : "success"
          }
        >
          {message}
        </Notice>
      ) : null}
      <Button
        type="button"
        variant="outline"
        className="gap-2"
        onlineOnly
        disabled={busy}
        onClick={() => void ping(true)}
      >
        <RefreshCw
          className={busy ? "h-4 w-4 animate-spin" : "h-4 w-4"}
          aria-hidden
        />
        {busy ? "Pinging…" : "Ping cloud now"}
      </Button>
    </SettingsPart>
  );
}
