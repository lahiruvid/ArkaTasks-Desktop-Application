"use client";

import { useEffect, useState } from "react";
import { Plus, RefreshCw } from "lucide-react";
import { KrossbookingAccountCard } from "@/components/settings/krossbooking-account-card";
import { KrossbookingAccountForm } from "@/components/settings/krossbooking-account-form";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import { Notice, type NoticeTone } from "@/components/ui/notice";
import {
  errorText,
  getAppInfo,
  isDesktopApp,
  onUpdateStatus,
  removeKrossbookingAccount,
  type AppInfo,
  type KrossbookingAccount,
  type UpdateStatus,
} from "@/lib/desktop";
import { isKrossbookingPlace } from "@/lib/job-day";
import {
  keepPlacesOfRemovedAccount,
  nameHotel,
} from "@/lib/krossbooking-places";
import {
  connectAccount,
  forgetStatus,
  KB_SYNC_EVENT,
  syncAccount,
  syncAccounts,
} from "@/lib/krossbooking-sync";
import { getAllProperties, SYNC_EVENT } from "@/lib/store";
import {
  canSync,
  useKrossbooking,
  type AccountWithStatus,
  type KrossbookingState,
} from "@/lib/use-krossbooking";
import { reportProblem } from "@/lib/report-problem";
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

/** Version and updates, at the end of the section. */
function AppVersion() {
  const [info, setInfo] = useState<AppInfo | null>(null);
  useEffect(() => {
    void getAppInfo()
      .then(setInfo)
      .catch((e: unknown) =>
        reportProblem("settings", "App version not read", e)
      );
    const listening = onUpdateStatus((update) =>
      setInfo((current) => current && { ...current, update })
    );
    return () => void listening.then((stop) => stop());
  }, []);
  return info ? (
    <p className="border-t pt-4 text-sm text-slate-600">
      ArkaTasks for Windows, version {info.version}. {updateText(info.update)}
    </p>
  ) : null;
}

type Running = { accountId: string | "all"; what: "login" | "sync" };
type Message = { tone: NoticeTone; text: string };

function Accounts({ accounts }: KrossbookingState) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [running, setRunning] = useState<Running | null>(null);
  /** The account in the form, or "new". */
  const [editing, setEditing] = useState<string | null>(null);
  const [confirm, confirmDialog] = useConfirm();
  const ready = accounts.filter(canSync);

  const run = async (
    next: Running,
    work: () => Promise<Message[]>
  ): Promise<void> => {
    setRunning(next);
    setMessages([]);
    try {
      setMessages(await work());
    } catch (e) {
      setMessages([{ tone: "error", text: errorText(e) }]);
    } finally {
      setRunning(null);
    }
  };

  const runOne = (
    { id, name }: KrossbookingAccount,
    what: Running["what"],
    work: (accountId: string) => Promise<string>
  ) =>
    run({ accountId: id, what }, async () => [
      { tone: "success", text: `${name}: ${await work(id)}` },
    ]);

  const syncAll = () =>
    run({ accountId: "all", what: "sync" }, async () =>
      (await syncAccounts(ready)).map(({ account, ok, text }) => ({
        tone: ok ? ("success" as const) : ("error" as const),
        text: `${account.name}: ${text}`,
      }))
    );

  const onSaved = (saved: KrossbookingAccount[]) => {
    const added = saved.find((a) => !accounts.some((old) => old.id === a.id));
    const renamed = saved.find(({ id, name }) =>
      accounts.some((old) => old.id === id && old.name !== name)
    );
    // The Schedule shows this name on every device.
    if (renamed) nameHotel(renamed.hotel_id, renamed.name);
    setEditing(null);
    window.dispatchEvent(new Event(KB_SYNC_EVENT));
    if (added) void runOne(added, "login", connectAccount);
  };

  const remove = async (account: AccountWithStatus) => {
    const ok = await confirm({
      title: `Remove ${account.name}?`,
      body: "ArkaTasks stops syncing this account and forgets its login. Its places and jobs stay. You find the places in the Schedule under “Added by you”.",
      action: "Remove account",
      danger: true,
    });
    if (!ok) return;
    try {
      await removeKrossbookingAccount(account.id);
      keepPlacesOfRemovedAccount(account.id);
      forgetStatus(account.id);
      setMessages([{ tone: "success", text: `${account.name} is removed.` }]);
    } catch (e) {
      setMessages([{ tone: "error", text: errorText(e) }]);
    }
  };

  const form = (account: KrossbookingAccount | null) => (
    <KrossbookingAccountForm
      account={account}
      suggestedName={`Account ${accounts.length + 1}`}
      onSaved={onSaved}
      onCancel={() => setEditing(null)}
    />
  );

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {ready.length > 0 ? (
          <Button
            type="button"
            className="gap-2"
            onlineOnly
            disabled={running !== null}
            onClick={() => void syncAll()}
          >
            <RefreshCw
              className={cn(
                "h-4 w-4",
                running?.accountId === "all" && "animate-spin"
              )}
              aria-hidden
            />
            {running?.accountId === "all" ? "Syncing…" : "Sync all now"}
          </Button>
        ) : null}
        <Button
          type="button"
          variant={accounts.length > 0 ? "outline" : "default"}
          className="gap-2"
          onlineOnly
          disabled={running !== null}
          onClick={() => setEditing("new")}
        >
          <Plus className="h-4 w-4" aria-hidden />
          Add account
        </Button>
      </div>
      {running?.what === "login" ? (
        <Notice tone="info">
          Log in in the Krossbooking window. It closes by itself when the
          cleaning list has arrived.
        </Notice>
      ) : null}
      {messages.map((message) => (
        <Notice key={message.text} tone={message.tone}>
          {message.text}
        </Notice>
      ))}
      {editing === "new" ? form(null) : null}
      {accounts.length > 0 ? (
        <ul aria-label="Krossbooking accounts" className="space-y-3">
          {accounts.map((account) =>
            editing === account.id ? (
              <li key={account.id}>{form(account)}</li>
            ) : (
              <KrossbookingAccountCard
                key={account.id}
                account={account}
                running={
                  running?.accountId === account.id ? running.what : null
                }
                disabled={running !== null}
                onLogin={() => void runOne(account, "login", connectAccount)}
                onSync={() => void runOne(account, "sync", syncAccount)}
                onEdit={() => setEditing(account.id)}
                onRemove={() => void remove(account)}
              />
            )
          )}
        </ul>
      ) : (
        <p className="text-sm text-slate-700">
          No account yet. Add the Krossbooking account you use in the browser.
        </p>
      )}
      <p className="border-t pt-4 text-sm text-slate-600">
        You log in on Krossbooking&apos;s own page. ArkaTasks never sees or
        keeps your password.
      </p>
      {confirmDialog}
    </>
  );
}

function InDesktopApp() {
  const state = useKrossbooking();
  return (
    <>
      {state ? <Accounts {...state} /> : null}
      <AppVersion />
    </>
  );
}

export function KrossbookingSettings() {
  const [desktop, setDesktop] = useState(false);
  useEffect(() => setDesktop(isDesktopApp()), []);
  return desktop ? <InDesktopApp /> : <InBrowser />;
}
