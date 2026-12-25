import { useState } from "react";
import Link from "next/link";
import { Copy, MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import type { Recipient } from "@/lib/company-numbers";
import { copyText } from "@/lib/copy-text";
import { openSettingsSection } from "@/lib/settings-section";
import { fitsInLink } from "@/lib/whatsapp";

function CompanySettingsLink({ children }: { children: string }) {
  return (
    <Link
      href="/settings#company"
      onClick={() => openSettingsSection("company")}
      className="font-semibold underline"
    >
      {children}
    </Link>
  );
}

/** All places of the day in one text, for the numbers of the company and for nobody else. */
export function CompanyList({
  text,
  recipients,
  onSend,
}: {
  /** Null: nobody cleans on this day. */
  text: string | null;
  recipients: Recipient[];
  /** Opens one chat. */
  onSend: (phone: string, message: string) => void;
}) {
  const [copied, setCopied] = useState("");
  if (!text)
    return (
      <p className="text-sm text-slate-600">No cleaners assigned this day.</p>
    );
  const copy = async () =>
    setCopied(
      (await copyText(text))
        ? "Copied."
        : "Could not copy. Mark the text and press Ctrl+C."
    );
  return (
    <>
      {recipients.length === 0 ? (
        <Notice tone="info">
          There is no number yet.{" "}
          <CompanySettingsLink>
            Add one in Settings, Company
          </CompanySettingsLink>
        </Notice>
      ) : (
        <>
          <ul
            aria-label="Numbers of the company"
            className="divide-y rounded-lg border"
          >
            {recipients.map(({ name, phone }) => (
              <li
                key={phone}
                className="flex items-center justify-between gap-3 px-3 py-2"
              >
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold text-slate-900">
                    {name}
                  </span>
                  <span className="block text-xs text-slate-600">{phone}</span>
                </span>
                <Button
                  type="button"
                  size="sm"
                  className="shrink-0 gap-1.5 bg-emerald-700 hover:bg-emerald-800"
                  aria-label={`Open chat with ${name}`}
                  onClick={() => onSend(phone, text)}
                >
                  <MessageCircle className="h-4 w-4" aria-hidden />
                  Open chat
                </Button>
              </li>
            ))}
          </ul>
          {fitsInLink(text) ? null : (
            <p className="text-sm text-slate-700">
              This list is too long for a WhatsApp link. &ldquo;Open chat&rdquo;
              copies it: paste it in the chat (Ctrl+V).
            </p>
          )}
          <p className="text-sm text-slate-700">
            <CompanySettingsLink>Change the numbers</CompanySettingsLink>
          </p>
        </>
      )}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-semibold text-slate-900">The message</h3>
          <span className="flex items-center gap-3">
            <span role="status" className="text-sm text-slate-700">
              {copied}
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="gap-1.5"
              onClick={() => void copy()}
            >
              <Copy className="h-4 w-4" aria-hidden />
              Copy
            </Button>
          </span>
        </div>
        <pre
          aria-label="The message"
          className="scroll-list max-h-72 whitespace-pre-wrap break-words rounded-lg bg-emerald-50 p-3 font-sans text-sm text-slate-900"
        >
          {text}
        </pre>
      </div>
    </>
  );
}
