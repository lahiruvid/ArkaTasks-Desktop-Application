import {
  AlertTriangle,
  CheckCircle2,
  CircleDashed,
  LogIn,
  Pencil,
  RefreshCw,
  Trash2,
} from "lucide-react";
import { format } from "date-fns";
import { addressOf } from "@/components/settings/krossbooking-account-form";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import type { SyncWarning } from "@/lib/desktop";
import { missingDays, warningsOf } from "@/lib/krossbooking-sync";
import { dayText } from "@/lib/krossbooking-texts";
import { isFailing, type AccountWithStatus } from "@/lib/use-krossbooking";
import { cn } from "@/lib/utils";

const states = {
  good: {
    label: "Connected",
    icon: CheckCircle2,
    className: "bg-emerald-100 text-emerald-900",
  },
  login: {
    label: "Login failed",
    icon: AlertTriangle,
    className: "bg-alarm-700 text-white",
  },
  sync: {
    label: "Sync failed",
    icon: AlertTriangle,
    className: "bg-alarm-700 text-white",
  },
  new: {
    label: "Not logged in yet",
    icon: CircleDashed,
    className: "bg-slate-200 text-slate-900",
  },
};

/** What the alert in the side menu means for these days, and what the owner can do. */
const warningTexts: Record<SyncWarning, (days: string) => string> = {
  "csv-failed": (days) =>
    `The CSV of ${days} failed. All cleanings are here, from the cleaning page. The address or the notes of a new cleaning can be missing. "Sync now" tries it again.`,
  "arrivals-differ": (days) =>
    `The arrivals of ${days} are not the same as in Krossbooking. All cleanings are here. Look in Krossbooking where guests arrive on the same day.`,
};

function stateOf({ status }: AccountWithStatus) {
  if (status.error) return status.error.login ? states.login : states.sync;
  return status.goodAt ? states.good : states.new;
}

export function KrossbookingAccountCard({
  account,
  running,
  disabled,
  onLogin,
  onSync,
  onEdit,
  onRemove,
}: {
  account: AccountWithStatus;
  running: "login" | "sync" | null;
  disabled: boolean;
  onLogin: () => void;
  onSync: () => void;
  onEdit: () => void;
  onRemove: () => void;
}) {
  const { status } = account;
  const { label, icon: Icon, className } = stateOf(account);
  const failed = isFailing(account);
  const days = missingDays(status).map(dayText);
  const lastSync = status.goodAt
    ? `Last good sync: ${format(new Date(status.goodAt), "d MMM, HH:mm")}`
    : "No sync yet. You log in once on Krossbooking's own page.";
  return (
    <li
      aria-label={account.name}
      className={cn(
        "rounded-lg border p-4",
        failed && "border-2 border-[#c2543e] bg-alarm-50"
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="break-words text-lg font-bold text-slate-900">
            {account.name}
          </h3>
          <p className="break-all text-sm text-slate-700">
            {addressOf(account.hotel_id)}
          </p>
        </div>
        <span
          className={cn(
            "flex items-center gap-1.5 rounded-full px-3 py-1 text-sm font-bold",
            className
          )}
        >
          <Icon className="h-4 w-4" aria-hidden />
          {label}
        </span>
      </div>
      <p
        className={cn(
          "mt-2 text-sm",
          failed ? "font-semibold text-alarm-800" : "text-slate-700"
        )}
      >
        {status.error ? `${status.error.message} ` : ""}
        {days.length > 0
          ? `Its places are missing for ${days.join(" and ")}. `
          : ""}
        {lastSync}
      </p>
      {warningsOf(status).map(({ warning, days }) => (
        <Notice key={warning} tone="warning" className="mt-3">
          {warningTexts[warning](days.map(dayText).join(" and "))}
        </Notice>
      ))}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button
          type="button"
          variant={
            status.goodAt && !status.error?.login ? "outline" : "default"
          }
          className="gap-2"
          onlineOnly
          disabled={disabled}
          onClick={onLogin}
        >
          <LogIn className="h-4 w-4" aria-hidden />
          {running === "login"
            ? "Waiting for login…"
            : status.goodAt
              ? "Log in again"
              : "Log in"}
        </Button>
        {status.goodAt ? (
          <Button
            type="button"
            variant="outline"
            className="gap-2"
            onlineOnly
            disabled={disabled}
            onClick={onSync}
          >
            <RefreshCw
              className={cn("h-4 w-4", running === "sync" && "animate-spin")}
              aria-hidden
            />
            {running === "sync" ? "Syncing…" : "Sync now"}
          </Button>
        ) : null}
        <Button
          type="button"
          variant="ghost"
          className="gap-2 text-slate-700"
          onlineOnly
          disabled={disabled}
          onClick={onEdit}
        >
          <Pencil className="h-4 w-4" aria-hidden />
          Change
        </Button>
        <Button
          type="button"
          variant="ghost"
          className="gap-2 text-slate-700"
          onlineOnly
          disabled={disabled}
          onClick={onRemove}
        >
          <Trash2 className="h-4 w-4" aria-hidden />
          Remove
        </Button>
      </div>
    </li>
  );
}
