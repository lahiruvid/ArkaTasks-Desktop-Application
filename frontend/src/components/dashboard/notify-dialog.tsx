"use client";

import { useState } from "react";
import { MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  sendWhatsAppBatch,
  toWhatsAppPhone,
  whatsAppUrl,
  type CleanerNotifyCard,
} from "@/lib/whatsapp";

/** WhatsApp messages of one day: one per cleaner, or all of them one by one. */
export function NotifyDialog({
  title,
  notifications,
  open,
  onOpenChange,
}: {
  title: string;
  notifications: CleanerNotifyCard[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchProgress, setBatchProgress] = useState<string | null>(null);

  const sendableCount = notifications.filter((c) =>
    toWhatsAppPhone(c.phone)
  ).length;

  const openWhatsApp = (card: CleanerNotifyCard) => {
    const phone = toWhatsAppPhone(card.phone);
    if (!phone) return;
    window.open(
      whatsAppUrl(phone, card.message),
      "_blank",
      "noopener,noreferrer"
    );
  };

  const sendAll = async () => {
    if (batchBusy || sendableCount === 0) return;
    setBatchBusy(true);
    setBatchProgress(`Sending 0 / ${sendableCount}…`);
    try {
      const { sent, skipped } = await sendWhatsAppBatch(
        notifications,
        (done, total) => setBatchProgress(`Sending ${done} / ${total}…`)
      );
      setBatchProgress(
        skipped > 0
          ? `Opened ${sent}. Skipped ${skipped} (no phone).`
          : `Opened ${sent} WhatsApp chat${sent === 1 ? "" : "s"}.`
      );
    } finally {
      setBatchBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) setBatchProgress(null);
      }}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>WhatsApp notify · {title}</DialogTitle>
          <DialogDescription>
            Each cleaner only sees places they are assigned to. Phone numbers
            need country code (e.g. 393331234567).
          </DialogDescription>
        </DialogHeader>

        {notifications.length > 0 && (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Button
              type="button"
              className="gap-2 bg-emerald-700 hover:bg-emerald-800 flex-1"
              disabled={batchBusy || sendableCount === 0}
              onClick={() => void sendAll()}
            >
              <MessageCircle className="h-4 w-4" aria-hidden />
              {batchBusy ? "Sending…" : `Send all (${sendableCount})`}
            </Button>
            {batchProgress ? (
              <p className="text-xs text-slate-600 sm:max-w-[40%]">
                {batchProgress}
              </p>
            ) : (
              <p className="text-xs text-slate-600 sm:max-w-[40%]">
                Opens chats one by one — allow pop-ups if asked.
              </p>
            )}
          </div>
        )}

        <div className="space-y-3">
          {notifications.length === 0 ? (
            <p className="text-sm text-slate-500">
              No cleaners assigned this day.
            </p>
          ) : (
            notifications.map((card) => {
              const phone = toWhatsAppPhone(card.phone);
              return (
                <div
                  key={card.employeeId}
                  className="rounded-lg border bg-slate-50 p-3 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-800">
                        {card.name}
                      </p>
                      <p className="text-xs text-slate-500">
                        {card.places.length} place
                        {card.places.length === 1 ? "" : "s"}
                        {card.phone ? ` · ${card.phone}` : " · no phone"}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      className="gap-1.5 shrink-0 bg-emerald-700 hover:bg-emerald-800"
                      disabled={!phone || batchBusy}
                      onClick={() => openWhatsApp(card)}
                    >
                      <MessageCircle className="h-3.5 w-3.5" aria-hidden />
                      Send
                    </Button>
                  </div>
                  <ul className="text-xs text-slate-600 space-y-2 pl-1">
                    {card.places.map((p, i) => (
                      <li key={`${p.placeName}-${i}`}>
                        <span className="font-medium text-slate-800">
                          {i + 1}. {p.placeName}
                          {p.ownerName ? ` (${p.ownerName})` : ""}
                        </span>
                        <span className="block pl-3">
                          Beds: {p.singleBeds} single / {p.doubleBeds} double
                        </span>
                        <span className="block pl-3">
                          Your pay:{" "}
                          {new Intl.NumberFormat("it-IT", {
                            style: "currency",
                            currency: "EUR",
                          }).format(p.price)}
                        </span>
                        <span className="block pl-3">
                          Team: {p.team.join(", ")}
                        </span>
                        {p.note ? (
                          <span className="block pl-3 text-teal-800">
                            Note: {p.note}
                          </span>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                  {!phone && (
                    <p className="text-xs text-amber-800">
                      Add a phone number on the Employees page to enable
                      WhatsApp.
                    </p>
                  )}
                </div>
              );
            })
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
