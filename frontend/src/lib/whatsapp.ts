import { copyText } from "@/lib/copy-text";

/** Only the digits. The phone should include the country code. Null: too short for a number. */
export function toWhatsAppPhone(
  phone: string | null | undefined
): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 8) return null;
  return digits;
}

/**
 * A chat with a text. Not the short `wa.me`: that one sends the browser on to this address, and
 * on the way it replaces every emoji with "\uFFFD".
 */
export function whatsAppUrl(phone: string, message: string): string {
  return `https://api.whatsapp.com/send?phone=${phone}&text=${encodeURIComponent(message)}`;
}

/** WhatsApp asks who gets the text. */
export const whatsAppShareUrl = (message: string): string =>
  `https://wa.me/?text=${encodeURIComponent(message)}`;

/**
 * Windows and its browsers open a link of about 2,000 characters. With a longer one nothing
 * happens, and nobody is told.
 */
const LONGEST_LINK = 2000;

export const fitsInLink = (message: string): boolean =>
  whatsAppUrl("000000000000000", message).length <= LONGEST_LINK;

const openLink = (url: string) =>
  window.open(url, "_blank", "noopener,noreferrer");

/** Where the text of an opened chat is. "failed": it could not be copied, so no chat opened. */
export type ChatText = "in-chat" | "copied" | "failed";

/** Opens a chat with this text. A text that is too long for a link is copied, to paste it. */
export async function openChat(
  phone: string,
  message: string
): Promise<ChatText> {
  if (fitsInLink(message)) {
    openLink(whatsAppUrl(phone, message));
    return "in-chat";
  }
  if (!(await copyText(message))) return "failed";
  openLink(`https://wa.me/${phone}`);
  return "copied";
}

export type ChatMessage = {
  name: string;
  phone: string | null;
  message: string;
};

export type BatchResult = {
  sent: number;
  withoutPhone: number;
  /** Names. Their text has to be pasted, so the owner opens these chats himself. */
  tooLong: string[];
};

/** Opens the chats one after the other: browsers block many new windows at once. */
export async function openChats(
  messages: ChatMessage[],
  onProgress?: (done: number, total: number) => void
): Promise<BatchResult> {
  const chats = messages.flatMap(({ name, phone, message }) => {
    const digits = toWhatsAppPhone(phone);
    return digits ? [{ name, digits, message }] : [];
  });
  const short = chats.filter((chat) => fitsInLink(chat.message));
  for (const [i, { digits, message }] of short.entries()) {
    if (i > 0) await new Promise((resolve) => setTimeout(resolve, 700));
    openLink(whatsAppUrl(digits, message));
    onProgress?.(i + 1, short.length);
  }
  return {
    sent: short.length,
    withoutPhone: messages.length - chats.length,
    tooLong: chats
      .filter((chat) => !fitsInLink(chat.message))
      .map((chat) => chat.name),
  };
}

export function buildReportWhatsAppMessage(
  ownerName: string,
  periodLabel: string,
  companyName: string
): string {
  const brand = companyName.trim() || "DClean";
  return [
    `Report ${periodLabel} — ${ownerName}`,
    "",
    `From ${brand}. Please find the PDF attached.`,
  ].join("\n");
}

/** Open one WhatsApp chat. Returns false if phone invalid. */
export function openWhatsAppChat(
  phone: string | null | undefined,
  message: string
): boolean {
  const digits = toWhatsAppPhone(phone);
  if (!digits) return false;
  window.open(whatsAppUrl(digits, message), "_blank", "noopener,noreferrer");
  return true;
}

/** Open chats in sequence (owner first, then optional self). */
export async function openWhatsAppChatsSequential(
  chats: { phone: string | null | undefined; message: string }[]
): Promise<{ opened: number; skipped: number }> {
  let opened = 0;
  let skipped = 0;
  for (let i = 0; i < chats.length; i++) {
    const ok = openWhatsAppChat(chats[i].phone, chats[i].message);
    if (ok) opened += 1;
    else skipped += 1;
    if (ok && i < chats.length - 1) {
      await new Promise((r) => setTimeout(r, 700));
    }
  }
  return { opened, skipped };
}
