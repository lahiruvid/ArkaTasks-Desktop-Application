"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { addDays, format, startOfDay } from "date-fns";
import {
  AlertTriangle,
  ArrowDown,
  CalendarPlus,
  CheckCircle2,
  MessageCircle,
} from "lucide-react";
import { AssignPopover } from "@/components/dashboard/assign-popover";
import { DaySummary } from "@/components/dashboard/day-summary";
import { NotifyDialog } from "@/components/dashboard/notify-dialog";
import { PlaceCard, placeCardId } from "@/components/dashboard/place-card";
import { NoCleaningsNote } from "@/components/sync/no-cleanings-note";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import type { Employee, Job, Property } from "@/types/database";
import {
  getActiveEmployees,
  getAllEmployees,
  getAllJobs,
  getAllProperties,
  getSettings,
  SYNC_EVENT,
  upsertJobForPlace,
} from "@/lib/store";
import { dayOverview, type PlaceDay } from "@/lib/day-overview";
import type { CleanTaps } from "@/lib/day-progress";
import { isPlannedForAnotherDay, jobsOnDay, tapDates } from "@/lib/job-day";
import { useCleanTaps } from "@/lib/use-clean-taps";
import { cn } from "@/lib/utils";
import { buildCleanerNotifications } from "@/lib/whatsapp";

type Day = "today" | "tomorrow";

/** The last assignment made here, for the message, the label and Undo. */
type Assigned = { placeId: string; dateKey: string; text: string };

const UNDO_SECONDS = 8;

/** The job of a place on the screen, straight from the store. */
const jobOf = (placeId: string, dateKey: string, taps: CleanTaps | null) =>
  jobsOnDay(getAllJobs(), dateKey, taps).get(placeId);

/** Cleaners who come to this place on this day. */
const assigneesOf = (job: Job | undefined, dateKey: string): string[] =>
  !job || job.status === "cancelled" || isPlannedForAnotherDay(job, dateKey)
    ? []
    : job.job_assignments.map((a) => a.employee_id);

/** Saves like a tick in the Schedule. No cleaners clears the day. */
function saveAssignees(
  placeId: string,
  dateKey: string,
  employeeIds: string[],
  jobId: string | undefined
): boolean {
  const property = getAllProperties().find((p) => p.id === placeId);
  if (!property || property.archived) return false;
  upsertJobForPlace({
    date: dateKey,
    property,
    employeeIds,
    employees: getAllEmployees(),
    jobId,
  });
  return true;
}

const grid =
  "grid grid-cols-2 gap-2.5 sm:grid-cols-[repeat(auto-fill,minmax(11.25rem,1fr))]";

const scrollToCard = (placeId: string) =>
  document
    .getElementById(placeCardId(placeId))
    ?.scrollIntoView({ block: "center" });

/** Stays at the top while its section scrolls by. Below the phone menu bar. */
const stickyRow =
  "sticky top-14 z-20 -mx-4 flex min-h-14 flex-wrap items-center justify-between gap-2 border-b border-transparent bg-background/85 px-4 py-2 backdrop-blur-lg lg:top-0 lg:-mx-8 lg:px-8";

function SectionTitle({
  id,
  dot,
  title,
  count,
}: {
  id: string;
  dot: string;
  title: string;
  count: number;
}) {
  return (
    <h2
      id={id}
      className="flex items-center gap-2 text-lg font-bold text-slate-900"
    >
      <span aria-hidden className={cn("h-3 w-3 rounded-full", dot)} />
      {title}
      <span className="font-medium text-slate-600">
        {count} {count === 1 ? "place" : "places"}
      </span>
    </h2>
  );
}

export function DashboardClient() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [properties, setProperties] = useState<Property[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [dayAnchor, setDayAnchor] = useState(() => startOfDay(new Date()));
  const [selected, setSelected] = useState<Day>("today");
  const [notifyOpen, setNotifyOpen] = useState(false);
  const [assigned, setAssigned] = useState<Assigned | null>(null);
  const noCleanerRef = useRef<HTMLElement>(null);

  const sync = useCallback(() => {
    setProperties(getAllProperties());
    setEmployees(getActiveEmployees());
    setJobs(getAllJobs());
    setDayAnchor(startOfDay(new Date()));
  }, []);

  useEffect(() => {
    sync();
    window.addEventListener(SYNC_EVENT, sync);
    window.addEventListener("focus", sync);
    const onVisible = () => {
      if (document.visibilityState === "visible") sync();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener(SYNC_EVENT, sync);
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [sync]);

  const today = dayAnchor;
  const tomorrow = startOfDay(addDays(dayAnchor, 1));
  const todayKey = format(today, "yyyy-MM-dd");
  const tomorrowKey = format(tomorrow, "yyyy-MM-dd");

  const taps = useCleanTaps(tapDates(jobs, [todayKey, tomorrowKey]));

  const date = selected === "today" ? today : tomorrow;
  const dateKey = selected === "today" ? todayKey : tomorrowKey;
  const dateLabel = format(date, "EEEE, MMMM d");

  const day = useMemo(
    () => dayOverview({ dateKey, jobs, properties, employees, taps }),
    [dateKey, jobs, properties, employees, taps]
  );

  const companyName = getSettings().company_name;
  const notifications = useMemo(
    () =>
      buildCleanerNotifications(
        dateLabel,
        day.jobs,
        new Map(employees.map((e) => [e.id, e.phone])),
        new Map(employees.map((e) => [e.id, e.name])),
        companyName
      ),
    [dateLabel, day.jobs, employees, companyName]
  );
  const placesByEmployee = useMemo(
    () => new Map(notifications.map((n) => [n.employeeId, n.places.length])),
    [notifications]
  );

  useEffect(() => {
    if (!assigned) return;
    const timer = window.setTimeout(
      () => setAssigned(null),
      UNDO_SECONDS * 1000
    );
    return () => window.clearTimeout(timer);
  }, [assigned]);

  const assign = (place: PlaceDay, employeeIds: string[]) => {
    // Another device may have assigned someone meanwhile: add, never replace.
    const job = jobOf(place.propertyId, dateKey, taps);
    const ids = new Set([...assigneesOf(job, dateKey), ...employeeIds]);
    if (!saveAssignees(place.propertyId, dateKey, [...ids], job?.id)) return;
    const names = employees
      .filter((e) => employeeIds.includes(e.id))
      .map((e) => e.name)
      .join(" and ");
    setAssigned({
      placeId: place.propertyId,
      dateKey,
      text: `${names} ${employeeIds.length === 1 ? "is" : "are"} assigned to ${place.name}`,
    });
    sync();
  };

  const undo = () => {
    if (!assigned) return;
    const { placeId, dateKey: day } = assigned;
    saveAssignees(placeId, day, [], jobOf(placeId, day, taps)?.id);
    setAssigned(null);
    sync();
  };

  const isNew = (p: PlaceDay) =>
    assigned?.placeId === p.propertyId && assigned.dateKey === dateKey;
  const noCleaner = day.places.filter((p) => p.status === "no-cleaner");
  const firstWithoutBeds = day.places.find((p) => p.needsBeds);
  const withoutBeds = day.places.filter((p) => p.needsBeds).length;
  const withCleaner = [
    ...day.places.filter((p) => p.status === "not-started" && isNew(p)),
    ...day.places.filter((p) => p.status === "not-started" && !isNew(p)),
    ...day.places.filter((p) => p.status === "cleaned"),
  ];

  return (
    <div className="space-y-4">
      <PageHeader
        title="Dashboard"
        description={dateLabel}
        actions={
          <>
            <div
              role="group"
              aria-label="Day"
              className="flex rounded-xl bg-teal-900/10 p-1"
            >
              {(["today", "tomorrow"] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  aria-pressed={selected === d}
                  onClick={() => setSelected(d)}
                  className="min-h-9 rounded-lg px-4 text-sm font-semibold text-slate-800 transition-colors hover:bg-white/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:bg-teal-900 aria-pressed:text-white coarse:min-h-11"
                >
                  {d === "today" ? "Today" : "Tomorrow"}{" "}
                  <span className="font-medium">
                    {format(d === "today" ? today : tomorrow, "d MMM")}
                  </span>
                </button>
              ))}
            </div>
            <Button
              type="button"
              className="gap-2"
              disabled={day.jobs.length === 0}
              onClick={() => setNotifyOpen(true)}
            >
              <MessageCircle className="h-4 w-4" aria-hidden />
              WhatsApp cleaners
            </Button>
            <Button asChild variant="outline" className="gap-2">
              <Link href={`/calendar?date=${dateKey}`}>
                <CalendarPlus className="h-4 w-4" aria-hidden />
                Edit schedule
              </Link>
            </Button>
          </>
        }
      />

      <DaySummary day={day} when={selected} />
      <NoCleaningsNote day={dateKey} />

      <section aria-labelledby="assigned-title">
        <div className={stickyRow}>
          <SectionTitle
            id="assigned-title"
            dot="bg-primary"
            title="Assigned"
            count={withCleaner.length}
          />
          <div className="flex flex-wrap items-center gap-2">
            {firstWithoutBeds ? (
              <button
                type="button"
                onClick={() => scrollToCard(firstWithoutBeds.propertyId)}
                className="flex min-h-10 items-center gap-2 rounded-full border border-alarm-400 bg-alarm-100 px-4 text-sm font-semibold text-alarm-800 transition-colors hover:bg-alarm-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-alarm-800 coarse:min-h-11"
              >
                <AlertTriangle className="h-4 w-4" aria-hidden />
                {withoutBeds} {withoutBeds === 1 ? "place" : "places"}: beds not
                set
              </button>
            ) : null}
            {noCleaner.length > 0 ? (
              <button
                type="button"
                onClick={() => noCleanerRef.current?.scrollIntoView()}
                className="flex min-h-10 items-center gap-2 rounded-full border border-amber-400 bg-amber-100 px-4 text-sm font-semibold text-amber-950 transition-colors hover:bg-amber-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-900 coarse:min-h-11"
              >
                <AlertTriangle className="h-4 w-4" aria-hidden />
                {noCleaner.length}{" "}
                {noCleaner.length === 1 ? "place has" : "places have"} no
                cleaner
                <ArrowDown className="h-4 w-4" aria-hidden />
              </button>
            ) : null}
          </div>
        </div>
        {withCleaner.length > 0 ? (
          <ul aria-labelledby="assigned-title" className={cn(grid, "pt-3")}>
            {withCleaner.map((p) => (
              <PlaceCard key={p.key} place={p} justAssigned={isNew(p)} />
            ))}
          </ul>
        ) : (
          <p className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-700">
            {day.places.length > 0 ? (
              `No one is assigned ${selected} yet. Choose the cleaners below.`
            ) : (
              <>
                No places yet. Add them in{" "}
                <Link href="/properties" className="font-semibold underline">
                  Properties
                </Link>
                .
              </>
            )}
          </p>
        )}
      </section>

      {noCleaner.length > 0 ? (
        <section
          ref={noCleanerRef}
          aria-labelledby="no-cleaner-title"
          className="scroll-mt-14 lg:scroll-mt-0"
        >
          <div className={stickyRow}>
            <SectionTitle
              id="no-cleaner-title"
              dot="bg-amber-500"
              title="No cleaner yet"
              count={noCleaner.length}
            />
            <p className="hidden text-sm text-slate-600 md:block">
              Assign a cleaner and the place moves up to Assigned
            </p>
          </div>
          <ul aria-labelledby="no-cleaner-title" className={cn(grid, "pt-3")}>
            {noCleaner.map((p) => (
              <PlaceCard
                key={p.key}
                place={p}
                action={
                  <AssignPopover
                    placeName={p.name}
                    employees={employees}
                    placesByEmployee={placesByEmployee}
                    onAssign={(ids) => assign(p, ids)}
                  />
                }
              />
            ))}
          </ul>
        </section>
      ) : null}

      <div
        role="status"
        className="pointer-events-none fixed inset-x-4 bottom-5 z-40 flex justify-center"
      >
        {assigned ? (
          <p className="pointer-events-auto flex items-center gap-3 rounded-xl bg-slate-900 py-1.5 pl-4 pr-2 text-sm font-medium text-white shadow-xl">
            <CheckCircle2
              className="h-5 w-5 shrink-0 text-emerald-300"
              aria-hidden
            />
            {assigned.text}
            <button
              type="button"
              onClick={undo}
              className="min-h-10 rounded-lg px-3 font-semibold text-emerald-300 underline hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              Undo
            </button>
          </p>
        ) : null}
      </div>

      <NotifyDialog
        title={selected === "today" ? "Today" : "Tomorrow"}
        notifications={notifications}
        open={notifyOpen}
        onOpenChange={setNotifyOpen}
      />
    </div>
  );
}
