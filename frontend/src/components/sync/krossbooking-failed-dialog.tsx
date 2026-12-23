"use client";

import { useEffect, useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { addDays, format, isSameDay } from "date-fns";
import {
  CalendarX2,
  CheckCircle2,
  LogIn,
  RefreshCw,
  Unplug,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { toSyncError } from "@/lib/desktop";
import {
  connectAccount,
  KB_FAILED_EVENT,
  missingDays,
  syncAccount,
} from "@/lib/krossbooking-sync";
import {
  isFailing,
  useKrossbooking,
  type AccountWithStatus,
} from "@/lib/use-krossbooking";
import { cn, parseLocalDate } from "@/lib/utils";

function dayName(day: string): string {
  const date = parseLocalDate(day);
  const now = new Date();
  if (isSameDay(date, now)) return "Today";
  return isSameDay(date, addDays(now, 1)) ? "Tomorrow" : "On";
}

function MissingDays({ days }: { days: string[] }) {
  return (
    <div className="rounded-2xl border border-alarm-300 bg-alarm-50 p-4">
      <p className="flex items-center gap-2 text-base font-bold text-alarm-800">
        <CalendarX2 className="h-5 w-5 shrink-0" aria-hidden />
        Its places are missing for
      </p>
      <ul className="mt-2 flex gap-2 text-base font-bold text-slate-900">
        {days.map((day) => (
          <li
            key={day}
            className="flex-1 rounded-xl bg-white px-3 py-2 text-center"
          >
            {dayName(day)}
            <span className="block text-sm font-medium text-slate-700">
              {format(parseLocalDate(day), "EEE d MMM")}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function FailedAccount({
  account,
  othersWork,
  onClose,
}: {
  account: AccountWithStatus;
  othersWork: boolean;
  onClose: () => void;
}) {
  const [running, setRunning] = useState<"login" | "sync" | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const { error } = account.status;
  const isLogin = !!error?.login;
  const days = missingDays(account.status);

  const run = async (what: "login" | "sync") => {
    setRunning(what);
    setProblem(null);
    try {
      await (what === "login"
        ? connectAccount(account.id)
        : syncAccount(account.id));
      onClose();
    } catch (e) {
      setProblem(toSyncError(e).message);
    } finally {
      setRunning(null);
    }
  };

  const login = (
    <Button
      key="login"
      type="button"
      variant={isLogin ? "default" : "outline"}
      className={cn("gap-2 rounded-xl", isLogin ? "h-12 text-base" : "h-11")}
      disabled={running !== null}
      onClick={() => void run("login")}
    >
      <LogIn className="h-5 w-5" aria-hidden />
      {running === "login" ? "Waiting for login…" : "Log in again"}
    </Button>
  );
  const sync = (
    <Button
      key="sync"
      type="button"
      variant={isLogin ? "outline" : "default"}
      className={cn("gap-2 rounded-xl", isLogin ? "h-11" : "h-12 text-base")}
      disabled={running !== null}
      onClick={() => void run("sync")}
    >
      <RefreshCw
        className={cn("h-4 w-4", running === "sync" && "animate-spin")}
        aria-hidden
      />
      {running === "sync" ? "Syncing…" : "Sync now"}
    </Button>
  );

  return (
    <>
      <div className="bg-[linear-gradient(105deg,#b4dccb,#dfe3cf_50%,#fad6bb)] px-6 pb-5 pt-6 text-center">
        <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-white text-alarm-700 shadow-sm">
          <Unplug className="h-8 w-8" aria-hidden />
        </span>
        <DialogPrimitive.Title className="mt-3 text-2xl font-bold text-slate-900">
          Krossbooking {isLogin ? "login" : "sync"} failed
        </DialogPrimitive.Title>
        <DialogPrimitive.Description className="mt-1 break-words text-base font-medium text-slate-800">
          Account: <strong>{account.name}</strong>
        </DialogPrimitive.Description>
      </div>
      <div className="space-y-4 p-6">
        {days.length > 0 ? <MissingDays days={days} /> : null}
        {!isLogin && error ? (
          <p className="text-sm font-medium text-slate-900">{error.message}</p>
        ) : null}
        <p className="flex items-start gap-2 text-sm text-slate-700">
          <CheckCircle2
            className="mt-0.5 h-4 w-4 shrink-0 text-primary"
            aria-hidden
          />
          {othersWork ? "Your other accounts work. " : ""}Nothing you set was
          changed.
        </p>
        {problem ? <Notice tone="error">{problem}</Notice> : null}
        <div className="grid gap-2">
          {isLogin ? login : sync}
          <div className="grid grid-cols-2 gap-2">
            {isLogin ? sync : login}
            <Button
              type="button"
              variant="ghost"
              className="h-11 rounded-xl"
              onClick={onClose}
            >
              Later
            </Button>
          </div>
        </div>
      </div>
      {/* Last, so that the keyboard starts at the button that helps. */}
      <DialogPrimitive.Close
        aria-label="Close"
        className="absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-full text-slate-800 hover:bg-white/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <X className="h-5 w-5" aria-hidden />
      </DialogPrimitive.Close>
    </>
  );
}

/**
 * Tells the owner at once when an account fails, one account after the other. It opens
 * again at every failure, so also at every start of the app while the problem lasts.
 */
export function KrossbookingFailedDialog() {
  const accounts = useKrossbooking()?.accounts ?? [];
  const [isOpen, setIsOpen] = useState(false);
  const [closed, setClosed] = useState<string[]>([]);

  useEffect(() => {
    const open = () => {
      setIsOpen(true);
      setClosed([]);
    };
    window.addEventListener(KB_FAILED_EVENT, open);
    return () => window.removeEventListener(KB_FAILED_EVENT, open);
  }, []);

  const account = isOpen
    ? accounts.find((a) => isFailing(a) && !closed.includes(a.id))
    : undefined;
  const close = () => account && setClosed([...closed, account.id]);

  return (
    <DialogPrimitive.Root
      open={!!account}
      onOpenChange={(open) => !open && close()}
    >
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-teal-950/50 backdrop-blur-sm" />
        <DialogPrimitive.Content className="fixed left-1/2 top-1/2 z-50 max-h-[calc(100vh-2rem)] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-3xl bg-white shadow-2xl">
          {account ? (
            <FailedAccount
              key={account.id}
              account={account}
              othersWork={accounts.some(
                (a) => a.status.goodAt && !isFailing(a)
              )}
              onClose={close}
            />
          ) : null}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
