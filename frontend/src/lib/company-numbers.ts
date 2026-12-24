/** The WhatsApp numbers of the company, next to the owner's own one in the settings. */

import { toWhatsAppPhone } from "@/lib/whatsapp";
import type { CompanyNumber, CompanyNumbers } from "@/types/database";

/** More than this is a mistake, and the window would get too long. */
export const MOST_NUMBERS = 10;

function readNumbers(raw: unknown): CompanyNumbers | undefined {
  const { list, updated_at } = (raw ?? {}) as Partial<CompanyNumbers>;
  if (!Array.isArray(list) || typeof updated_at !== "string") return undefined;
  const numbers = list.flatMap((item: Partial<CompanyNumber> | null) =>
    typeof item?.phone === "string" && item.phone.trim()
      ? [{ name: String(item.name ?? "").trim(), phone: item.phone.trim() }]
      : []
  );
  return { list: numbers.slice(0, MOST_NUMBERS), updated_at };
}

/**
 * The newest list. It has its own time: a device that changed something else later must not
 * bring its older numbers back. Undefined when there never was a list.
 */
export function mergeCompanyNumbers(
  a: unknown,
  b?: unknown
): CompanyNumbers | undefined {
  const [first, second] = [readNumbers(a), readNumbers(b)];
  if (!first || !second) return first ?? second;
  return first.updated_at < second.updated_at ? second : first;
}

export type Recipient = { name: string; phone: string };

/** Who can get the list of a day: the owner first. Each valid number once, digits only. */
export function listRecipients(
  ownNumber: string | null,
  numbers: CompanyNumbers | undefined
): Recipient[] {
  const recipients = new Map<string, Recipient>();
  const all = [{ name: "You", phone: ownNumber }, ...(numbers?.list ?? [])];
  for (const { name, phone } of all) {
    const digits = toWhatsAppPhone(phone);
    if (digits && !recipients.has(digits))
      recipients.set(digits, { name: name || digits, phone: digits });
  }
  return [...recipients.values()];
}
