import { useState } from "react";
import { MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { CleanerMessage } from "@/lib/day-messages";
import {
  fitsInLink,
  openChats,
  toWhatsAppPhone,
  type BatchResult,
} from "@/lib/whatsapp";

/** What "Send all" did, for example "Opened 2. Skipped 1 (no phone)." */
function resultText({ sent, withoutPhone, tooLong }: BatchResult): string {
  const lines = [
    withoutPhone > 0
      ? `Opened ${sent}. Skipped ${withoutPhone} (no phone).`
      : `Opened ${sent} WhatsApp chat${sent === 1 ? "" : "s"}.`,
  ];
  if (tooLong.length > 0)
    lines.push(
      `Press Send for ${tooLong.join(", ")}: the message is too long for a link.`
    );
  return lines.join(" ");
}

/** One message for each cleaner, sent one by one or all of them. */
export function CleanerMessages({
  messages,
  onSend,
}: {
  messages: CleanerMessage[];
  /** Opens one chat. */
  onSend: (phone: string, message: string) => void;
}) {
  const [isBusy, setIsBusy] = useState(false);
  const [progress, setProgress] = useState(
    "Opens chats one by one — allow pop-ups if asked."
  );
  const sendable = messages.filter((m) => toWhatsAppPhone(m.phone)).length;

  const sendAll = async () => {
    setIsBusy(true);
    setProgress(`Sending 0 / ${sendable}…`);
    const result = await openChats(messages, (done, total) =>
      setProgress(`Sending ${done} / ${total}…`)
    );
    setProgress(resultText(result));
    setIsBusy(false);
  };

  if (messages.length === 0)
    return (
      <p className="text-sm text-slate-600">No cleaners assigned this day.</p>
    );
  return (
    <>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Button
          type="button"
          className="flex-1 gap-2 bg-emerald-700 hover:bg-emerald-800"
          disabled={isBusy || sendable === 0}
          onClick={() => void sendAll()}
        >
          <MessageCircle className="h-4 w-4" aria-hidden />
          {isBusy ? "Sending…" : `Send all (${sendable})`}
        </Button>
        <p role="status" className="text-xs text-slate-600 sm:max-w-[40%]">
          {progress}
        </p>
      </div>
      <div className="space-y-3">
        {messages.map(({ employeeId, name, phone, places, message }) => {
          const digits = toWhatsAppPhone(phone);
          return (
            <div
              key={employeeId}
              className="space-y-2 rounded-lg border bg-slate-50 p-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold text-slate-800">{name}</p>
                  <p className="text-xs text-slate-600">
                    {places.length} place{places.length === 1 ? "" : "s"}
                    {phone ? ` · ${phone}` : " · no phone"}
                  </p>
                </div>
                <Button
                  size="sm"
                  className="shrink-0 gap-1.5 bg-emerald-700 hover:bg-emerald-800"
                  disabled={!digits || isBusy}
                  onClick={() => digits && onSend(digits, message)}
                >
                  <MessageCircle className="h-3.5 w-3.5" aria-hidden />
                  Send
                </Button>
              </div>
              <ul className="space-y-2 pl-1 text-xs text-slate-600">
                {places.map(({ cleaners, title, details }, i) => (
                  <li key={`${title}-${i}`}>
                    <span className="block">
                      {i + 1}. {cleaners}
                    </span>
                    <span className="block pl-3 font-medium text-slate-800">
                      {title}
                    </span>
                    {details.map((line) => (
                      <span key={line} className="block pl-3">
                        {line}
                      </span>
                    ))}
                  </li>
                ))}
              </ul>
              {!digits ? (
                <p className="text-xs text-amber-800">
                  Add a phone number on the Employees page to enable WhatsApp.
                </p>
              ) : fitsInLink(message) ? null : (
                <p className="text-xs text-slate-700">
                  This message is too long for a WhatsApp link.
                  &ldquo;Send&rdquo; copies it: paste it in the chat (Ctrl+V).
                </p>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
}
