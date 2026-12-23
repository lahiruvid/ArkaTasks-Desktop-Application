"use client";

import { useEffect, useState } from "react";
import { Copy, MessageCircle } from "lucide-react";
import { SettingsField } from "@/components/settings/settings-section";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { SaveButton, type SaveState } from "@/components/ui/save-button";
import { toPhoneLink } from "@/lib/phone-link";
import {
  flushPendingLocalWrite,
  getSettings,
  saveSettings,
  SYNC_EVENT,
} from "@/lib/store";
import { whatsAppShareUrl } from "@/lib/whatsapp";

function ShareLink({ link }: { link: string }) {
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied("yes");
    } catch {
      setCopied("failed");
    }
  };
  const share = () =>
    window.open(
      whatsAppShareUrl(
        `Open this link on your phone to see the places you clean: ${link}`
      ),
      "_blank",
      "noopener,noreferrer"
    );

  return (
    <div className="rounded-lg border bg-slate-50 p-4">
      <p className="text-sm text-slate-700">
        Send this link to your employees:
      </p>
      <p className="mt-1 break-all text-lg font-bold text-slate-900">{link}</p>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button type="button" className="gap-2" onClick={share}>
          <MessageCircle className="h-4 w-4" aria-hidden />
          Share on WhatsApp
        </Button>
        <Button
          type="button"
          variant="outline"
          className="gap-2"
          onClick={() => void copy()}
        >
          <Copy className="h-4 w-4" aria-hidden />
          Copy link
        </Button>
        <span role="status" className="text-sm font-medium text-slate-900">
          {copied === "yes" ? "Copied." : null}
          {copied === "failed"
            ? "Could not copy. Mark the link and press Ctrl+C."
            : null}
        </span>
      </div>
      <p className="mt-3 text-sm text-slate-700">
        WhatsApp opens with the link ready. You choose who gets it and press
        send.
      </p>
    </div>
  );
}

/** The address of the web app that employees open on their phone. */
export function PhoneLinkSettings() {
  const [saved, setSaved] = useState("");
  const [address, setAddress] = useState("");
  const [dirty, setDirty] = useState(false);
  const [state, setState] = useState<SaveState>({ kind: "idle" });

  // A sync must not overwrite the field while the owner is typing in it.
  useEffect(() => {
    const sync = () => {
      const link = getSettings().phone_link ?? "";
      setSaved(link);
      if (!dirty) setAddress(link);
    };
    sync();
    window.addEventListener(SYNC_EVENT, sync);
    return () => window.removeEventListener(SYNC_EVENT, sync);
  }, [dirty]);

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const link = address.trim() ? toPhoneLink(address) : "";
    if (link === null) {
      setState({
        kind: "error",
        message: "This is not a web address. It starts with https://",
      });
      return;
    }
    saveSettings({ phone_link: link });
    flushPendingLocalWrite();
    setSaved(link);
    setAddress(link);
    setDirty(false);
    setState({ kind: "saved" });
  };

  return (
    <>
      <form onSubmit={save} className="max-w-xl space-y-4" noValidate>
        <SettingsField
          id="phone-link-address"
          label="Web app address"
          help="Only the owner can change this address."
        >
          <Input
            id="phone-link-address"
            type="url"
            value={address}
            onChange={(e) => {
              setDirty(true);
              setState({ kind: "idle" });
              setAddress(e.target.value);
            }}
            placeholder="https://"
            autoComplete="off"
            aria-describedby="phone-link-address-help"
          />
        </SettingsField>
        <SaveButton state={state}>Save address</SaveButton>
      </form>
      {saved ? (
        <ShareLink link={saved} />
      ) : (
        <Notice tone="info">
          There is no phone link yet. Type the address of the web app above when
          it is ready.
        </Notice>
      )}
    </>
  );
}
