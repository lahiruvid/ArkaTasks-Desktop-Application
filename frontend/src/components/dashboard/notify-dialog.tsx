"use client";

import { useState } from "react";
import { CleanerMessages } from "@/components/dashboard/cleaner-messages";
import { CompanyList } from "@/components/dashboard/company-list";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Notice, type NoticeTone } from "@/components/ui/notice";
import type { Recipient } from "@/lib/company-numbers";
import type { CleanerMessage } from "@/lib/day-messages";
import { openChat, type ChatText } from "@/lib/whatsapp";

type Audience = "cleaners" | "company";

const AUDIENCES: { key: Audience; label: string; help: string }[] = [
  {
    key: "cleaners",
    label: "Each cleaner",
    help: "Each cleaner only sees places they are assigned to. Phone numbers need country code (e.g. 393331234567).",
  },
  {
    key: "company",
    label: "One list for the company",
    help: "All places of the day in one message, for the numbers in Settings, Company. Cleaners do not get it.",
  },
];

/** Nothing to say when the text waits in the chat: WhatsApp shows it. */
const AFTER_OPENING: Record<
  ChatText,
  { tone: NoticeTone; text: string } | null
> = {
  "in-chat": null,
  copied: {
    tone: "success",
    text: "The message is copied, because it is too long for a link. Paste it in the chat (Ctrl+V) and press send.",
  },
  failed: {
    tone: "error",
    text: "This message is too long for a link, and it could not be copied. Mark the text, press Ctrl+C, and paste it in the chat.",
  },
};

/** The WhatsApp messages of one day: one for each cleaner, or one list for the company. */
export function NotifyDialog({
  title,
  messages,
  list,
  recipients,
  withEmojis,
  onEmojisChange,
  open,
  onOpenChange,
}: {
  title: string;
  messages: CleanerMessage[];
  /** Null: nobody cleans on this day. */
  list: string | null;
  /** The numbers of the company. */
  recipients: Recipient[];
  /** The messages have emojis. */
  withEmojis: boolean;
  onEmojisChange: (withEmojis: boolean) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [audience, setAudience] = useState<Audience>("cleaners");
  const [opened, setOpened] = useState<ChatText>("in-chat");
  const choose = (next: Audience) => {
    setAudience(next);
    setOpened("in-chat");
  };
  const send = (phone: string, message: string) =>
    void openChat(phone, message).then(setOpened);
  const note = AFTER_OPENING[opened];

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) choose("cleaners");
      }}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>WhatsApp notify · {title}</DialogTitle>
          <DialogDescription>
            {AUDIENCES.find(({ key }) => key === audience)?.help}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <label className="-my-2 flex min-h-11 w-fit cursor-pointer items-center gap-3 text-sm font-semibold text-slate-900">
            <input
              type="checkbox"
              className="h-5 w-5 shrink-0 accent-teal-700"
              checked={withEmojis}
              onChange={(e) => {
                onEmojisChange(e.target.checked);
                // A text that was copied before is not this one any more.
                setOpened("in-chat");
              }}
            />
            Include emojis
          </label>
          <div
            role="group"
            aria-label="Who gets a message"
            className="grid grid-cols-2 gap-1 rounded-xl bg-teal-900/10 p-1"
          >
            {AUDIENCES.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                aria-pressed={audience === key}
                onClick={() => choose(key)}
                className="min-h-10 rounded-lg px-2 text-sm font-semibold text-slate-800 transition-colors hover:bg-white/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-teal-900 aria-pressed:text-white coarse:min-h-11"
              >
                {label}
              </button>
            ))}
          </div>
          {/* In sight, however far down the list the button is. */}
          {note ? (
            <Notice tone={note.tone} className="sticky top-0 z-10 shadow-sm">
              {note.text}
            </Notice>
          ) : null}
          {audience === "cleaners" ? (
            <CleanerMessages messages={messages} onSend={send} />
          ) : (
            // The key: another text is not copied yet.
            <CompanyList
              key={list}
              text={list}
              recipients={recipients}
              onSend={send}
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
