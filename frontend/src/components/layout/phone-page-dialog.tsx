"use client";

import { useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Notice } from "@/components/ui/notice";
import { toPhoneLink } from "@/lib/phone-link";
import {
  flushPendingLocalWrite,
  getSettings,
  saveSettings,
  SYNC_EVENT,
} from "@/lib/store";

const STEPS: React.ReactNode[] = [
  "Point the iPhone camera at the code and open the page.",
  <>
    Press Share, then <strong>Add to Home Screen</strong>.
  </>,
  "Open the sun on the home screen.",
  "Sign in with Google.",
  <>
    Press <strong>Turn on alerts</strong>, then Allow.
  </>,
];

function QrCode({ link, onChange }: { link: string; onChange: () => void }) {
  return (
    <>
      <div className="flex flex-col items-center gap-8 md:flex-row">
        <div className="shrink-0 rounded-xl border border-slate-300 bg-white p-5">
          <QRCodeSVG
            value={link}
            size={280}
            level="M"
            fgColor="#0f172a"
            role="img"
            aria-label="QR code of the phone page"
          />
        </div>
        <ol className="space-y-4">
          {STEPS.map((step, i) => (
            <li key={i} className="flex items-start gap-3">
              <span
                aria-hidden
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-amber-400 font-extrabold text-slate-900"
              >
                {i + 1}
              </span>
              <span className="pt-1 text-base text-slate-900">{step}</span>
            </li>
          ))}
        </ol>
      </div>
      <p className="flex flex-wrap items-center gap-x-3 text-sm text-slate-600">
        <span className="min-w-0 break-all">{link}</span>
        <Button type="button" variant="ghost" size="sm" onClick={onChange}>
          Change address
        </Button>
      </p>
    </>
  );
}

function AddressForm({ link, onSaved }: { link: string; onSaved: () => void }) {
  const [address, setAddress] = useState(link);
  const [isWrong, setIsWrong] = useState(false);

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    // Empty: no phone page. That also ends the syncs every 15 minutes.
    const next = address.trim() ? toPhoneLink(address) : "";
    setIsWrong(next === null);
    if (next === null) return;
    saveSettings({ owner_phone_link: next });
    flushPendingLocalWrite();
    onSaved();
  };

  return (
    <form onSubmit={save} noValidate className="space-y-3">
      <Label htmlFor="phone-page-address">Address of the phone page</Label>
      <Input
        id="phone-page-address"
        type="url"
        value={address}
        onChange={(e) => {
          setIsWrong(false);
          setAddress(e.target.value);
        }}
        placeholder="https://"
        autoComplete="off"
        aria-invalid={isWrong}
      />
      {isWrong ? (
        <Notice tone="error">
          This is not a web address. It starts with https://
        </Notice>
      ) : null}
      <Button type="submit">Save address</Button>
    </form>
  );
}

/** The QR code of the owner's own phone page: render `dialog` once and call `open`. */
export function usePhonePage(): { open: () => void; dialog: React.ReactNode } {
  const [isOpen, setIsOpen] = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const [link, setLink] = useState("");

  useEffect(() => {
    const sync = () => setLink(getSettings().owner_phone_link ?? "");
    sync();
    window.addEventListener(SYNC_EVENT, sync);
    return () => window.removeEventListener(SYNC_EVENT, sync);
  }, []);

  const open = () => {
    setIsEditing(false);
    setIsOpen(true);
  };
  const dialog = (
    <Dialog open={isOpen} onOpenChange={setIsOpen}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Open ArkaTasks on your phone</DialogTitle>
          <DialogDescription>
            It shows today&apos;s places and tells you about a new check-in.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-5">
          {link && !isEditing ? (
            <QrCode link={link} onChange={() => setIsEditing(true)} />
          ) : (
            <AddressForm
              link={link}
              onSaved={() => {
                setLink(getSettings().owner_phone_link ?? "");
                setIsEditing(false);
              }}
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
  return { open, dialog };
}
