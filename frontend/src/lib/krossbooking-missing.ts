/** What a sync did not find next to the check-outs, and how the owner hears about it. */

import type { CleaningList, SyncWarning } from "@/lib/desktop";
import type { UnreadDetail } from "@/types/database";

export type MissingDetails = {
  warnings: SyncWarning[];
  /** In how many places the detail was not found */
  unread: Partial<Record<UnreadDetail, number>>;
};

export function missingIn({ rows, warnings }: CleaningList): MissingDetails {
  const unread: MissingDetails["unread"] = {};
  for (const detail of rows.flatMap((row) => row.unread))
    unread[detail] = (unread[detail] ?? 0) + 1;
  return { warnings, unread };
}

const PEOPLE = "fa-user or fa-male";
const CLOCK = "fa-clock-o";

/** `cssClass`: what marks the detail on Krossbooking's page (krossbooking_page.rs) */
const DETAILS: Record<UnreadDetail, { name: string; cssClass: string }> = {
  "check-out": { name: "check-out time", cssClass: CLOCK },
  "guests-leaving": { name: "leaving guests", cssClass: PEOPLE },
  "check-in": { name: "check-in time", cssClass: CLOCK },
  "guests-arriving": { name: "next guests", cssClass: PEOPLE },
};
const ORDER = Object.keys(DETAILS) as UnreadDetail[];

/** For one place: "Not found in Krossbooking: check-out time, next guests" */
export const unreadText = (unread: readonly UnreadDetail[]): string => {
  const names = ORDER.filter((detail) => unread.includes(detail)).map(
    (detail) => DETAILS[detail].name
  );
  return `Not found in Krossbooking: ${names.join(", ")}`;
};

/** The CSV is not about Krossbooking's page. It has its own alert. */
const TOTALS: Record<Exclude<SyncWarning, "csv-failed">, string> = {
  "guests-differ": "The number of guests is not Krossbooking's total.",
  "arrivals-differ":
    "The same-day check-ins are not Krossbooking's total. Look there which places have one.",
};

/** One sentence for each thing that these days miss. */
export function missingLines(days: readonly MissingDetails[]): string[] {
  const lines: string[] = [];
  for (const detail of ORDER) {
    const count = days.reduce((n, { unread }) => n + (unread[detail] ?? 0), 0);
    if (count === 0) continue;
    const { name, cssClass } = DETAILS[detail];
    const places = `${count} ${count === 1 ? "place" : "places"}`;
    lines.push(`No ${name} in ${places}: class ${cssClass} not found.`);
  }
  for (const [warning, text] of Object.entries(TOTALS))
    if (days.some((day) => (day.warnings as string[]).includes(warning)))
      lines.push(text);
  return lines;
}
