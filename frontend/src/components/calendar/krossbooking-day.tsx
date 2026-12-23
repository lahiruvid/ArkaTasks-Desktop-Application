"use client";

import { useState } from "react";
import Link from "next/link";
import { AlertTriangle, LogIn, RefreshCw } from "lucide-react";
import { cleaningDay, shiftDay } from "@/lib/cleaning-day";
import { isDesktopApp } from "@/lib/desktop";
import {
  accountDay,
  connectAccount,
  syncAccount,
  syncDays,
} from "@/lib/krossbooking-sync";
import { dayText } from "@/lib/krossbooking-texts";
import { openSettingsSection } from "@/lib/settings-section";
import {
  useKrossbooking,
  type AccountWithStatus,
} from "@/lib/use-krossbooking";
import { cn } from "@/lib/utils";

const button =
  "inline-flex h-9 shrink-0 items-center gap-1.5 rounded-md border px-3 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 coarse:h-11";

/** Why the list of this account is not here, or null when it is here and has places. */
function AccountLine({
  account,
  day,
  isAlone,
}: {
  account: AccountWithStatus;
  day: string;
  /** The only account: its name says nothing new. */
  isAlone: boolean;
}) {
  const [isRunning, setIsRunning] = useState(false);
  const { status } = account;
  const state = accountDay(status, day);
  const isBusy = isRunning || account.isSyncing;
  const name = isAlone ? "" : `${account.name}: `;

  const run = async (work: (accountId: string) => Promise<string>) => {
    setIsRunning(true);
    try {
      await work(account.id);
    } catch {
      // The alert and this line show the new status.
    } finally {
      setIsRunning(false);
    }
  };
  const syncButton = (className: string) => (
    <button
      type="button"
      disabled={isBusy}
      onClick={() => void run(syncAccount)}
      className={cn(button, className)}
    >
      <RefreshCw
        className={cn("h-4 w-4", isBusy && "animate-spin")}
        aria-hidden
      />
      {isBusy ? "Syncing…" : "Sync now"}
    </button>
  );
  const loginButton = (text: string, className: string) => (
    <button
      type="button"
      disabled={isBusy}
      onClick={() => void run(connectAccount)}
      className={cn(button, className)}
    >
      <LogIn className="h-4 w-4" aria-hidden />
      {isBusy ? "Waiting for login…" : text}
    </button>
  );
  const primary = "border-primary bg-primary text-white";

  if (state === "failed") {
    const what = status.error?.login ? "login failed" : "sync failed";
    // An older list of this day is still on the screen.
    const missing = status.rows[day] === undefined ? "places" : "changes";
    return (
      <p
        role="alert"
        className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-alarm-400 bg-alarm-50 py-1 pl-3 pr-1 font-bold text-alarm-800"
      >
        <span className="flex min-w-0 items-center gap-2">
          <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
          {account.name}: {what}. Its {missing} for {dayText(day)} are missing
        </span>
        {status.error?.login
          ? loginButton("Log in again", "border-alarm-400 bg-white")
          : syncButton("border-alarm-400 bg-white")}
      </p>
    );
  }
  if (state === "empty")
    return (
      <p>
        {name}Krossbooking has no cleanings for {dayText(day)}
      </p>
    );
  if (state === "has-cleanings") return null;
  if (!syncDays().includes(day))
    return (
      <p>
        {name}
        {day > cleaningDay()
          ? `Krossbooking's list for ${dayText(day)} comes on ${dayText(shiftDay(day, -1))}`
          : `No Krossbooking list was saved for ${dayText(day)}`}
      </p>
    );
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {name}
      {status.goodAt ? "Not synced yet" : "Not logged in yet"}
      {status.goodAt ? syncButton(primary) : loginButton("Log in", primary)}
    </p>
  );
}

/** What the app knows about Krossbooking's lists of this day. Null: the rows already say it. */
function useDayText(day: string, hasPlaces: boolean): React.ReactNode {
  const krossbooking = useKrossbooking();
  if (!isDesktopApp())
    return hasPlaces ? null : (
      <p>
        No places from Krossbooking for {dayText(day)}. The ArkaTasks app on the
        computer brings them here.
      </p>
    );
  if (!krossbooking) return hasPlaces ? null : <p>Loading…</p>;
  const { accounts } = krossbooking;
  if (accounts.length === 0)
    return (
      <p>
        No Krossbooking account yet.{" "}
        <Link
          href="/settings#krossbooking"
          onClick={() => openSettingsSection("krossbooking")}
          className="font-semibold underline"
        >
          Add one in Settings
        </Link>
      </p>
    );
  const isQuiet = (account: AccountWithStatus) => {
    const state = accountDay(account.status, day);
    // Places of a day without a saved list speak for themselves.
    const isOldList = state === "not-synced" && !syncDays().includes(day);
    return state === "has-cleanings" || (hasPlaces && isOldList);
  };
  const lines = accounts.filter((account) => !isQuiet(account));
  if (lines.length === 0)
    return hasPlaces ? null : (
      <p>
        All places of Krossbooking&apos;s list for {dayText(day)} are archived
        or already cleaned
      </p>
    );
  return lines.map((account) => (
    <AccountLine
      key={account.id}
      account={account}
      day={day}
      isAlone={accounts.length === 1}
    />
  ));
}

/**
 * A table row under the heading "From Krossbooking". It lets the owner tell a day without
 * cleanings from a day that did not load.
 */
export function KrossbookingDayRow({
  day,
  hasPlaces,
  columns,
}: {
  day: string;
  /** The section has places on this day. */
  hasPlaces: boolean;
  columns: number;
}) {
  const text = useDayText(day, hasPlaces);
  return text ? (
    <tr className="border-b border-kross-200 bg-kross-50">
      <td colSpan={columns} className="p-0">
        <div className="sticky left-0 w-fit max-w-[calc(100vw-3rem)] space-y-1.5 px-3 py-2.5 text-sm font-medium text-slate-900">
          {text}
        </div>
      </td>
    </tr>
  ) : null;
}
