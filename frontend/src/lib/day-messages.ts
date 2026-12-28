/**
 * The WhatsApp messages about one day: one for each cleaner, and one list of all places for
 * the company.
 */

import { isSameDayCheckIn, nextGuests } from "@/lib/job-day";
import { guestsText, sameDayLine } from "@/lib/krossbooking-texts";
import { formatCurrency, splitPayShares } from "@/lib/utils";
import type { ChatMessage } from "@/lib/whatsapp";
import type { Employee, Job } from "@/types/database";

/** What both kinds of messages are made of. */
export type MessageDay = {
  /** For example "Friday, December 25" */
  label: string;
  jobs: Job[];
  employees: Employee[];
  companyName: string;
  /** False: plain text */
  withEmojis: boolean;
};

export type MessagePlace = {
  /** For example "Anna, Bruno" */
  cleaners: string;
  /** For example "Casa Olivo (Owner One), 4 guests" */
  title: string;
  /** For example "Out 10:00, same-day check-in 15:00" or "Beds: 1 single / 2 double" */
  details: string[];
};

export type CleanerMessage = ChatMessage & {
  employeeId: string;
  places: MessagePlace[];
};

const CLEANER = "👤";
const PLACE = "🏠";

/** A job that somebody cleans, with the names of the cleaners as they are today. */
type PlannedJob = {
  job: Job;
  team: string[];
  /** What each of them earns, in the same order */
  shares: number[];
};

function plannedJobs({ jobs, employees }: MessageDay): PlannedJob[] {
  const names = new Map(employees.map((e) => [e.id, e.name]));
  return jobs
    .filter((j) => j.status !== "cancelled" && j.job_assignments.length > 0)
    .map((job) => ({
      job,
      team: job.job_assignments.map(
        (a) => names.get(a.employee_id) ?? a.employee_name
      ),
      shares: splitPayShares(
        Number(job.employee_pay_amount ?? job.charged_amount) || 0,
        job.job_assignments.length
      ),
    }));
}

/** "Casa Olivo, 4 guests". The guests are the next ones, for the beds and towels. */
function titleOf(job: Job, withOwner: boolean): string {
  const owner = withOwner ? job.owner_name.trim() : "";
  const guests = nextGuests(job);
  return [
    owner ? `${job.place_name} (${owner})` : job.place_name,
    ...(guests > 0 ? [guestsText(guests)] : []),
  ].join(", ");
}

/** The cleaners have only the hours between these two times. */
const sameDayOf = (job: Job): string[] =>
  job.krossbooking && isSameDayCheckIn(job, job.date)
    ? [sameDayLine(job.krossbooking)]
    : [];

const bedsOf = (job: Job): string =>
  `Beds: ${Number(job.single_beds) || 0} single / ${Number(job.double_beds) || 0} double`;

/** "Pay: 35,00 €", and for several cleaners also what each of them gets. */
function payOf(shares: number[]): string {
  const total = formatCurrency(shares.reduce((sum, share) => sum + share, 0));
  return shares.length > 1
    ? `Pay: ${total} (${shares.map(formatCurrency).join(" + ")})`
    : `Pay: ${total}`;
}

const noteOf = (job: Job): string[] => {
  const note = job.notes?.trim();
  return note ? [`Note: ${note}`] : [];
};

/** One place, in the order that both kinds of messages have. */
function placeOf(
  { job, team }: PlannedJob,
  {
    withEmojis,
    withOwner,
    pay,
  }: { withEmojis: boolean; withOwner: boolean; pay: string }
): MessagePlace {
  const line = (emoji: string, text: string) =>
    withEmojis ? `${emoji} ${text}` : text;
  return {
    cleaners: line(CLEANER, team.join(", ")),
    title: line(PLACE, titleOf(job, withOwner)),
    details: [...sameDayOf(job), bedsOf(job), pay, ...noteOf(job)],
  };
}

/** "1. Anna, Bruno" with the place and its details below. */
const entry = (
  { cleaners, title, details }: MessagePlace,
  index: number
): string =>
  [
    `${index + 1}. ${cleaners}`,
    `   ${title}`,
    ...details.map((d) => `   ${d}`),
  ].join("\n");

/** One message for each cleaner, with their own places only. */
export function cleanerMessages(day: MessageDay): CleanerMessage[] {
  const { label, employees, companyName, withEmojis } = day;
  const phones = new Map(employees.map((e) => [e.id, e.phone]));
  const cleaners = new Map<string, Omit<CleanerMessage, "message">>();
  for (const planned of plannedJobs(day)) {
    const { job, team, shares } = planned;
    job.job_assignments.forEach(({ employee_id, employees: saved }, i) => {
      const cleaner = cleaners.get(employee_id) ?? {
        employeeId: employee_id,
        name: team[i],
        phone: phones.get(employee_id) ?? saved?.phone ?? null,
        places: [],
      };
      cleaner.places.push(
        placeOf(planned, {
          withEmojis,
          withOwner: true,
          pay: `Your pay: ${formatCurrency(shares[i])}`,
        })
      );
      cleaners.set(employee_id, cleaner);
    });
  }
  return [...cleaners.values()]
    .map((cleaner) => ({
      ...cleaner,
      message: [
        `Hi ${cleaner.name}, Your cleaning schedule for ${label}:`,
        ...cleaner.places.map(entry),
        companyName,
      ].join("\n\n"),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * All places of the day, who cleans them and for how much, for the owner and his office only.
 * Null: nobody cleans on this day.
 */
export function companyList(day: MessageDay): string | null {
  const { label, companyName, withEmojis } = day;
  const places = plannedJobs(day).map((planned) =>
    placeOf(planned, {
      withEmojis,
      withOwner: false,
      pay: payOf(planned.shares),
    })
  );
  if (places.length === 0) return null;
  const count = `${places.length} ${places.length === 1 ? "place" : "places"}`;
  return [
    `${companyName}: ${label}\n${count}`,
    places.map(entry).join("\n"),
  ].join("\n\n");
}
