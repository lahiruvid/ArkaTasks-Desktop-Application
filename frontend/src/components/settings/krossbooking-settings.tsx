"use client";

import { useCallback, useEffect, useState } from "react";
import { KeyRound, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Notice, type NoticeTone } from "@/components/ui/notice";
import {
  KrossbookingLoginDialog,
  type LoginDialogMode,
} from "@/components/settings/krossbooking-login-dialog";
import {
  deletePassword,
  errorText,
  getAppInfo,
  isDesktopApp,
  onUpdateStatus,
  type AppInfo,
  type UpdateStatus,
} from "@/lib/desktop";
import {
  deleteAccount,
  listAccounts,
  updateAccount,
  type KbAccount,
} from "@/lib/krossbooking-accounts";
import { refreshKrossbookingPlaces } from "@/lib/krossbooking-places";
import {
  KB_SYNC_EVENT,
  outcomeText,
  syncKrossbooking,
} from "@/lib/krossbooking-sync";
import { getAllJobs, getAllProperties, SYNC_EVENT } from "@/lib/store";
import { cn } from "@/lib/utils";

const statusBadge = {
  ok: { label: "OK", variant: "success" },
  error: { label: "Error", variant: "warning" },
  never: { label: "Never synced", variant: "secondary" },
} as const;

const when = (iso: string) => new Date(iso).toLocaleString();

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

/** Places that left Krossbooking but still have a job from today on. */
function placesToCheck(): string[] {
  const d = new Date();
  const today = new Date(d.getTime() - d.getTimezoneOffset() * 60_000)
    .toISOString()
    .slice(0, 10);
  const used = new Set(
    getAllJobs()
      .filter((j) => j.date >= today && j.status !== "cancelled")
      .map((j) => j.property_id)
  );
  return getAllProperties()
    .filter((p) => p.external_removed && !p.archived && used.has(p.id))
    .map((p) => p.name);
}

export function KrossbookingSettings() {
  const [desktop, setDesktop] = useState(false);
  const [accounts, setAccounts] = useState<KbAccount[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [message, setMessage] = useState<{
    tone: NoticeTone;
    text: string;
  } | null>(null);
  /** The login that is syncing, "all", or null. */
  const [syncing, setSyncing] = useState<string | null>(null);
  const [dialog, setDialog] = useState<LoginDialogMode | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  const [toCheck, setToCheck] = useState<string[]>([]);
  const [info, setInfo] = useState<AppInfo | null>(null);

  const load = useCallback(async () => {
    try {
      setAccounts(await listAccounts());
      setLoadError(null);
    } catch (e) {
      setLoadError(errorText(e));
    }
  }, []);

  useEffect(() => {
    const isDesktop = isDesktopApp();
    setDesktop(isDesktop);
    void load();
    const refreshPlaces = () => setToCheck(placesToCheck());
    const reload = () => void load();
    refreshPlaces();
    window.addEventListener(SYNC_EVENT, refreshPlaces);
    window.addEventListener(KB_SYNC_EVENT, reload);
    let stopUpdates: Promise<() => void> | null = null;
    if (isDesktop) {
      void getAppInfo()
        .then(setInfo)
        .catch(() => undefined);
      stopUpdates = onUpdateStatus((update) =>
        setInfo((current) => current && { ...current, update })
      );
    }
    return () => {
      window.removeEventListener(SYNC_EVENT, refreshPlaces);
      window.removeEventListener(KB_SYNC_EVENT, reload);
      void stopUpdates?.then((stop) => stop()).catch(() => undefined);
    };
  }, [load]);

  const sync = async (accountId?: string) => {
    setSyncing(accountId ?? "all");
    setMessage(null);
    try {
      const outcome = await syncKrossbooking(accountId);
      setMessage({
        tone: outcome.accounts.every((a) => a.ok) ? "success" : "error",
        text: outcomeText(outcome),
      });
    } catch (e) {
      setMessage({ tone: "error", text: errorText(e) });
    } finally {
      setSyncing(null);
    }
  };

  const toggle = async (account: KbAccount) => {
    setMessage(null);
    try {
      await updateAccount(account.id, account.label, !account.enabled);
    } catch (e) {
      setMessage({ tone: "error", text: errorText(e) });
    }
    await load();
  };

  const remove = async (account: KbAccount) => {
    const ok = await confirm({
      title: `Remove "${account.label}"?`,
      body: "Removes this login and its saved password from this computer. Places already pulled stay in your list, archived. A place with a job from today on is not archived.",
      action: "Remove login",
      danger: true,
    });
    if (!ok) return;
    setMessage(null);
    try {
      await deleteAccount(account.id);
      await deletePassword(account.id);
      await refreshKrossbookingPlaces();
      setMessage({ tone: "success", text: `"${account.label}" was removed.` });
    } catch (e) {
      setMessage({ tone: "error", text: errorText(e) });
    }
    await load();
  };

  return (
    <>
      {desktop ? null : (
        <Notice tone="info">
          Krossbooking sync runs in the ArkaTasks desktop app on your computer.
          Here you see its status.
        </Notice>
      )}
      {toCheck.length > 0 ? (
        <Notice tone="warning">
          No longer in Krossbooking, but still in the schedule:{" "}
          <strong>{toCheck.join(", ")}</strong>. Check these jobs, then archive
          the place in Properties.
        </Notice>
      ) : null}
      {message ? <Notice tone={message.tone}>{message.text}</Notice> : null}
      {loadError ? <Notice tone="error">{loadError}</Notice> : null}

      {accounts === null && !loadError ? (
        <p className="text-sm text-slate-600" role="status">
          Loading logins…
        </p>
      ) : null}
      {accounts?.length === 0 ? (
        <p className="rounded-lg border border-dashed p-4 text-sm text-slate-600">
          No Krossbooking login yet.
          {desktop ? " Add one to pull its places." : ""}
        </p>
      ) : null}
      {accounts && accounts.length > 0 ? (
        <ul className="space-y-3">
          {accounts.map((a) => (
            <li
              key={a.id}
              aria-label={a.label}
              className={cn(
                "rounded-lg border p-4",
                !a.enabled && "bg-slate-50"
              )}
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="flex flex-wrap items-center gap-2 font-semibold text-slate-900">
                    {a.label}
                    <Badge variant={statusBadge[a.last_status].variant}>
                      {statusBadge[a.last_status].label}
                    </Badge>
                  </h3>
                  <p className="break-words text-sm text-slate-600">
                    {a.hotel_id} · {a.username}
                  </p>
                  <p className="text-sm text-slate-600">
                    {a.last_sync_at
                      ? `Last good sync: ${when(a.last_sync_at)}`
                      : "No good sync yet"}
                  </p>
                </div>
                {desktop ? (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={a.enabled}
                    aria-label={`Sync ${a.label}`}
                    onClick={() => void toggle(a)}
                    className="flex min-h-11 items-center gap-2 rounded-md px-1 text-sm font-medium text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "flex h-6 w-11 items-center rounded-full p-0.5 transition-colors",
                        a.enabled ? "bg-primary" : "bg-slate-500"
                      )}
                    >
                      <span
                        className={cn(
                          "h-5 w-5 rounded-full bg-white transition-transform",
                          a.enabled && "translate-x-5"
                        )}
                      />
                    </span>
                    {a.enabled ? "On" : "Off"}
                  </button>
                ) : (
                  <span className="text-sm font-medium text-slate-700">
                    {a.enabled ? "On" : "Off"}
                  </span>
                )}
              </div>
              {a.last_status === "error" && a.last_error ? (
                <p className="mt-2 text-sm font-medium text-red-700">
                  {a.last_error}
                </p>
              ) : null}
              {desktop ? (
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="gap-1.5"
                    disabled={syncing !== null || !a.enabled}
                    onClick={() => void sync(a.id)}
                  >
                    <RefreshCw
                      className={cn(
                        "h-4 w-4",
                        syncing === a.id && "animate-spin"
                      )}
                      aria-hidden
                    />
                    {syncing === a.id ? "Syncing…" : "Sync now"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="gap-1.5"
                    onClick={() => setDialog({ kind: "label", account: a })}
                  >
                    <Pencil className="h-4 w-4" aria-hidden />
                    Edit label
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="gap-1.5"
                    onClick={() => setDialog({ kind: "password", account: a })}
                  >
                    <KeyRound className="h-4 w-4" aria-hidden />
                    Change password
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="gap-1.5 text-red-700"
                    onClick={() => void remove(a)}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden />
                    Remove
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {desktop ? (
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            className="gap-2"
            disabled={!!loadError}
            onClick={() => setDialog({ kind: "add" })}
          >
            <Plus className="h-4 w-4" aria-hidden />
            Add login
          </Button>
          {accounts && accounts.length > 1 ? (
            <Button
              type="button"
              variant="outline"
              className="gap-2"
              disabled={syncing !== null}
              onClick={() => void sync()}
            >
              <RefreshCw
                className={cn("h-4 w-4", syncing === "all" && "animate-spin")}
                aria-hidden
              />
              {syncing === "all" ? "Syncing…" : "Sync all now"}
            </Button>
          ) : null}
        </div>
      ) : null}
      {desktop && info ? (
        <p className="border-t pt-4 text-sm text-slate-600">
          ArkaTasks for Windows, version {info.version}.{" "}
          {updateText(info.update)}
        </p>
      ) : null}

      {dialog ? (
        <KrossbookingLoginDialog
          mode={dialog}
          onClose={() => setDialog(null)}
          onSaved={(text, tone) => {
            setMessage({ tone, text });
            void load();
          }}
        />
      ) : null}
      {confirmDialog}
    </>
  );
}
