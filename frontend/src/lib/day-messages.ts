/**
 * The WhatsApp messages about one day: one for each cleaner, and one list of all places for
 * the company.
 */

import { nextGuests } from "@/lib/job-day";
import { checkInLine, guestsText } from "@/lib/krossbooking-texts";
import { formatCurrency, splitPayShares } from "@/lib/utils";
import type { ChatMessage } from "@/lib/whatsapp";
import type { Employee, Job } from "@/types/database";

export type CleanerPlace = {
  /** For example "Casa Olivo (Owner One), 4 guests" */
  title: string;
  /** For example "Same-day check-in: 27 Dec, 15:00" or "Beds: 1 single / 2 double" */
  details: string[];
};

export type CleanerMessage = ChatMessage & {
  employeeId: string;
  places: CleanerPlace[];
};

/** Jobs that somebody cleans, with the names of the cleaners as they are today. */
function planned(jobs: Job[], employees: Employee[]) {
  const names = new Map(employees.map((e) => [e.id, e.name]));
  return jobs
    .filter((j) => j.status !== "cancelled" && j.job_assignments.length > 0)
    .map((job) => ({
      job,
      team: job.job_assignments.map(
        (a) => names.get(a.employee_id) ?? a.employee_name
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

/** When the next guests come, so that the cleaners are done before that. */
const checkInOf = ({ krossbooking, date }: Job): string[] => {
  const line = krossbooking && checkInLine(krossbooking, date);
  return line ? [line] : [];
};

const bedsOf = (job: Job): string =>
  `Beds: ${Number(job.single_beds) || 0} single / ${Number(job.double_beds) || 0} double`;

const teamOf = (names: string[]): string => `Team: ${names.join(", ")}`;

const noteOf = (job: Job): string[] => {
  const note = job.notes?.trim();
  return note ? [`Note: ${note}`] : [];
};

/** "1. Casa Olivo" with its details below. */
const entry = ({ title, details }: CleanerPlace, index: number): string =>
  [`${index + 1}. ${title}`, ...details.map((line) => `   ${line}`)].join("\n");

/** One message for each cleaner, with their own places only. */
export function cleanerMessages(
  dayLabel: string,
  jobs: Job[],
  employees: Employee[],
  companyName: string
): CleanerMessage[] {
  const phones = new Map(employees.map((e) => [e.id, e.phone]));
  const cleaners = new Map<string, Omit<CleanerMessage, "message">>();
  for (const { job, team } of planned(jobs, employees)) {
    const shares = splitPayShares(
      Number(job.employee_pay_amount ?? job.charged_amount) || 0,
      team.length
    );
    job.job_assignments.forEach(({ employee_id, employees: saved }, i) => {
      const cleaner = cleaners.get(employee_id) ?? {
        employeeId: employee_id,
        name: team[i],
        phone: phones.get(employee_id) ?? saved?.phone ?? null,
        places: [],
      };
      cleaner.places.push({
        title: titleOf(job, true),
        details: [
          ...checkInOf(job),
          bedsOf(job),
          `Your pay: ${formatCurrency(shares[i] ?? 0)}`,
          teamOf(team),
          ...noteOf(job),
        ],
      });
      cleaners.set(employee_id, cleaner);
    });
  }
  return [...cleaners.values()]
    .map((cleaner) => ({
      ...cleaner,
      message: [
        `Hi ${cleaner.name}, Your cleaning schedule for ${dayLabel}:`,
        ...cleaner.places.map(entry),
        companyName,
      ].join("\n\n"),
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * All places of the day and who cleans them, for the owner and his office. Without the pay:
 * that is between the owner and each cleaner. Null: nobody cleans on this day.
 */
export function companyList(
  dayLabel: string,
  jobs: Job[],
  employees: Employee[],
  companyName: string
): string | null {
  const places = planned(jobs, employees).map(({ job, team }) => ({
    title: titleOf(job, false),
    details: [...checkInOf(job), bedsOf(job), teamOf(team), ...noteOf(job)],
  }));
  if (places.length === 0) return null;
  const count = `${places.length} ${places.length === 1 ? "place" : "places"}`;
  return [
    `${companyName}: ${dayLabel}\n${count}`,
    places.map(entry).join("\n"),
  ].join("\n\n");
}
