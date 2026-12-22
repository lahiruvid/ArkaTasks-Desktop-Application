"use client";

import { useState } from "react";
import { Loader2, PlugZap } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Notice, type NoticeTone } from "@/components/ui/notice";
import { SaveButton, type SaveState } from "@/components/ui/save-button";
import { SettingsField } from "@/components/settings/settings-section";
import { errorText, savePassword, testLogin } from "@/lib/desktop";
import {
  addAccount,
  updateAccount,
  type KbAccount,
} from "@/lib/krossbooking-accounts";

export type LoginDialogMode =
  | { kind: "add" }
  | { kind: "label"; account: KbAccount }
  | { kind: "password"; account: KbAccount };

const HOTEL_ID = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/** "https://my-hotel.krossbooking.com/..." and "My-Hotel" both become "my-hotel". */
export function cleanHotelId(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\.krossbooking\.com.*$/, "")
    .replace(/\/.*$/, "");
}

/**
 * Add a login, rename it, or change its password. The password goes only to the desktop
 * app, which keeps it in Windows Credential Manager, and is cleared from the form.
 */
export function KrossbookingLoginDialog({
  mode,
  onClose,
  onSaved,
}: {
  mode: LoginDialogMode;
  onClose: () => void;
  onSaved: (message: string, tone: NoticeTone) => void;
}) {
  const account = mode.kind === "add" ? null : mode.account;
  const [label, setLabel] = useState(account?.label ?? "");
  const [hotel, setHotel] = useState(account?.hotel_id ?? "");
  const [username, setUsername] = useState(account?.username ?? "");
  const [password, setPassword] = useState("");
  const [state, setState] = useState<SaveState>({ kind: "idle" });
  const [test, setTest] = useState<
    { kind: "running" } | { kind: "ok" } | { kind: "error"; text: string }
  >();

  const hotelId = cleanHotelId(hotel);
  const hotelError =
    hotel.trim() && !HOTEL_ID.test(hotelId)
      ? "Use only the first part of your Krossbooking address: letters, digits and dashes."
      : null;
  const needsPassword = mode.kind !== "label";
  const canTest =
    !!hotelId && !hotelError && !!username.trim() && password !== "";
  const canSave =
    mode.kind === "label" ? !!label.trim() : !!label.trim() && canTest;

  const change = (set: (value: string) => void) => (value: string) => {
    setState({ kind: "idle" });
    setTest(undefined);
    set(value);
  };

  const runTest = async () => {
    setTest({ kind: "running" });
    try {
      await testLogin(hotelId, username, password);
      setTest({ kind: "ok" });
    } catch (e) {
      setTest({ kind: "error", text: errorText(e) });
    }
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave) return;
    setState({ kind: "saving" });
    let added = false;
    try {
      if (mode.kind === "label") {
        await updateAccount(mode.account.id, label, mode.account.enabled);
        onSaved("Label saved.", "success");
      } else if (mode.kind === "password") {
        await savePassword(mode.account.id, password);
        onSaved("New password saved on this computer.", "success");
      } else {
        const id = await addAccount(label, hotelId, username);
        added = true;
        await savePassword(id, password);
        onSaved("Login saved. Tap Sync now to pull its places.", "success");
      }
      setPassword("");
      onClose();
    } catch (error) {
      setPassword("");
      const text = errorText(error);
      if (added) {
        onSaved(
          `The login is in the list, but its password was not saved. ${text} Use "Change password".`,
          "warning"
        );
        onClose();
      } else {
        setState({ kind: "error", message: text });
      }
    }
  };

  const title = {
    add: "Add Krossbooking login",
    label: "Edit label",
    password: "Change password",
  }[mode.kind];

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {needsPassword
              ? "The password is saved only on this computer, in Windows Credential Manager."
              : "The label is only a name for you."}
          </DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(e) => void save(e)}
          className="space-y-4"
          autoComplete="off"
          noValidate
        >
          {mode.kind !== "password" ? (
            <SettingsField
              id="kb-label"
              label="Label"
              help="For example the name of the building."
            >
              <Input
                id="kb-label"
                value={label}
                onChange={(e) => change(setLabel)(e.target.value)}
                aria-describedby="kb-label-help"
                autoComplete="off"
                required
              />
            </SettingsField>
          ) : null}
          {mode.kind === "add" ? (
            <>
              <SettingsField
                id="kb-hotel"
                label="Hotel ID"
                help="The first part of your Krossbooking address: hotel-id.krossbooking.com"
                error={hotelError}
              >
                <Input
                  id="kb-hotel"
                  value={hotel}
                  onChange={(e) => change(setHotel)(e.target.value)}
                  aria-describedby="kb-hotel-help"
                  aria-invalid={!!hotelError}
                  autoComplete="off"
                  spellCheck={false}
                  required
                />
              </SettingsField>
              <SettingsField
                id="kb-username"
                label="Username"
                help="Use a Krossbooking sub-account, not your main one."
              >
                <Input
                  id="kb-username"
                  value={username}
                  onChange={(e) => change(setUsername)(e.target.value)}
                  aria-describedby="kb-username-help"
                  autoComplete="off"
                  spellCheck={false}
                  required
                />
              </SettingsField>
            </>
          ) : null}
          {needsPassword ? (
            <SettingsField id="kb-password" label="Password">
              <Input
                id="kb-password"
                type="password"
                value={password}
                onChange={(e) => change(setPassword)(e.target.value)}
                autoComplete="new-password"
                required
              />
            </SettingsField>
          ) : null}

          {test?.kind === "ok" ? (
            <Notice tone="success">The login works.</Notice>
          ) : null}
          {test?.kind === "error" ? (
            <Notice tone="error">{test.text}</Notice>
          ) : null}

          <div className="flex flex-wrap items-start gap-3">
            <SaveButton state={state} disabled={!canSave}>
              Save
            </SaveButton>
            {needsPassword ? (
              <Button
                type="button"
                variant="outline"
                className="gap-2"
                disabled={!canTest || test?.kind === "running"}
                onClick={() => void runTest()}
              >
                {test?.kind === "running" ? (
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
                ) : (
                  <PlugZap className="h-4 w-4" aria-hidden />
                )}
                {test?.kind === "running" ? "Testing…" : "Test login"}
              </Button>
            ) : null}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
