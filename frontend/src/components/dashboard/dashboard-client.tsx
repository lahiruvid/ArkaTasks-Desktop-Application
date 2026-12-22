"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { addDays, format, startOfDay } from "date-fns";
import { CalendarPlus, ChevronDown, MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DaySummary } from "@/components/dashboard/day-summary";
import { NotifyDialog } from "@/components/dashboard/notify-dialog";
import { PlaceCard } from "@/components/dashboard/place-card";
import { PageHeader } from "@/components/layout/page-header";
import type { Employee, Job, Property } from "@/types/database";
import {
  getActiveEmployees,
  getAllJobs,
  getAllProperties,
  getSettings,
  SYNC_EVENT,
} from "@/lib/store";
import { loadCleanTaps } from "@/lib/clean-taps";
import { dayOverview, type PlaceStatus } from "@/lib/day-overview";
import type { CleanTaps } from "@/lib/day-progress";
import { cn } from "@/lib/utils";
import { buildCleanerNotifications } from "@/lib/whatsapp";

const accents = {
  today: {
    header: "bg-gradient-to-br from-teal-800 via-teal-700 to-cyan-700",
    glow: "bg-emerald-300/50",
    body: "border-teal-200 bg-teal-50",
    whatsapp: "text-teal-900",
  },
  tomorrow: {
    header: "bg-gradient-to-br from-indigo-900 via-indigo-700 to-violet-700",
    glow: "bg-fuchsia-300/40",
    body: "border-indigo-200 bg-indigo-50",
    whatsapp: "text-indigo-900",
  },
} as const;

/** Open work first, then what still needs a cleaner, then what is finished. */
const groups: { status: PlaceStatus; title: string }[] = [
  { status: "not-started", title: "To clean" },
  { status: "no-cleaner", title: "No cleaner yet" },
  { status: "cleaned", title: "Cleaned" },
];

const headerButton =
  "flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900";

function DaySchedulePanel({
  title,
  subtitle,
  dateKey,
  jobs,
  properties,
  employees,
  accent,
  taps,
}: {
  title: string;
  subtitle: string;
  dateKey: string;
  jobs: Job[];
  properties: Property[];
  employees: Employee[];
  accent: keyof typeof accents;
  taps: CleanTaps | null;
}) {
  const [open, setOpen] = useState(true);
  const [notifyOpen, setNotifyOpen] = useState(false);
  const colors = accents[accent];
  const headingId = `day-${accent}`;
  const placesId = `${headingId}-places`;
  const scheduleHref = `/calendar?date=${dateKey}`;

  const day = useMemo(
    () => dayOverview({ dateKey, jobs, properties, employees, taps }),
    [dateKey, jobs, properties, employees, taps]
  );

  const companyName = getSettings().company_name;
  const notifications = useMemo(
    () =>
      buildCleanerNotifications(
        subtitle,
        day.jobs,
        new Map(employees.map((e) => [e.id, e.phone])),
        new Map(employees.map((e) => [e.id, e.name])),
        companyName
      ),
    [subtitle, day.jobs, employees, companyName]
  );

  return (
    <section
      aria-labelledby={headingId}
      className={cn(
        "flex min-w-0 flex-col self-start overflow-hidden rounded-2xl border shadow-sm",
        colors.body
      )}
    >
      <div
        className={cn(
          "relative isolate flex flex-col gap-4 overflow-hidden p-4 text-white sm:p-5",
          colors.header
        )}
      >
        {/* Soft light behind the glass bar. */}
        <div
          aria-hidden
          className={cn(
            "absolute -right-10 top-10 -z-10 h-56 w-56 rounded-full blur-3xl",
            colors.glow
          )}
        />
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 id={headingId} className="text-2xl font-bold tracking-tight">
              {title}
            </h2>
            <p className="text-sm text-white/90">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={() => setOpen(!open)}
            aria-expanded={open}
            aria-controls={placesId}
            aria-label={`${open ? "Hide" : "Show"} the places of ${title.toLowerCase()}`}
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-black/20 transition-colors hover:bg-black/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <ChevronDown
              aria-hidden
              className={cn(
                "h-5 w-5 transition-transform motion-reduce:transition-none",
                open && "rotate-180"
              )}
            />
          </button>
        </div>

        <DaySummary day={day} title={title} />

        <div className="flex flex-wrap gap-2">
          {day.jobs.length > 0 ? (
            <button
              type="button"
              onClick={() => setNotifyOpen(true)}
              className={cn(
                headerButton,
                "flex-1 basis-56 bg-white hover:bg-slate-100",
                colors.whatsapp
              )}
            >
              <MessageCircle className="h-4 w-4" aria-hidden />
              WhatsApp notify cleaners
            </button>
          ) : null}
          <Link
            href={scheduleHref}
            aria-label={`Edit the schedule of ${title.toLowerCase()}`}
            className={cn(
              headerButton,
              "flex-1 basis-36 bg-black/25 hover:bg-black/40"
            )}
          >
            <CalendarPlus className="h-4 w-4" aria-hidden />
            Edit schedule
          </Link>
        </div>
      </div>

      <div id={placesId} hidden={!open} className="space-y-5 p-4 sm:p-5">
        {day.places.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-700">
            No places yet. Add them in{" "}
            <Link href="/properties" className="font-semibold underline">
              Properties
            </Link>
            .
          </p>
        ) : null}
        {groups.map(({ status, title: groupTitle }) => {
          const places = day.places.filter((p) => p.status === status);
          if (places.length === 0) return null;
          return (
            <div key={status}>
              <h3 className="mb-2 text-sm font-semibold text-slate-800">
                {groupTitle} ({places.length})
              </h3>
              <ul
                aria-label={groupTitle}
                className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,14.5rem),1fr))] gap-3"
              >
                {places.map((p) => (
                  <PlaceCard
                    key={p.key}
                    place={p}
                    scheduleHref={scheduleHref}
                  />
                ))}
              </ul>
            </div>
          );
        })}
      </div>

      <NotifyDialog
        title={title}
        notifications={notifications}
        open={notifyOpen}
        onOpenChange={setNotifyOpen}
      />
    </section>
  );
}

export function DashboardClient() {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [properties, setProperties] = useState<Property[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [dayAnchor, setDayAnchor] = useState(() => startOfDay(new Date()));
  const [taps, setTaps] = useState<CleanTaps | null>(null);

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

  // Cleaner taps arrive in Supabase, not in this device's data: check on open,
  // when the app comes back to the front, and once a minute while it is visible.
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (document.visibilityState !== "visible") return;
      const next = await loadCleanTaps([todayKey, tomorrowKey]);
      if (!cancelled && next) setTaps(next);
    };
    void load();
    const timer = window.setInterval(() => void load(), 60_000);
    const onVisible = () => void load();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [todayKey, tomorrowKey]);

  return (
    <div className="space-y-5">
      <PageHeader
        title="Dashboard"
        description="What is cleaned today and tomorrow, and by whom."
        actions={
          <Button asChild className="gap-2">
            <Link href="/calendar">
              <CalendarPlus className="h-5 w-5" aria-hidden />
              Set schedule
            </Link>
          </Button>
        }
      />

      <div className="grid gap-5 lg:grid-cols-2">
        <DaySchedulePanel
          title="Today"
          subtitle={format(today, "EEEE, MMMM d")}
          dateKey={todayKey}
          jobs={jobs}
          properties={properties}
          employees={employees}
          accent="today"
          taps={taps}
        />
        <DaySchedulePanel
          title="Tomorrow"
          subtitle={format(tomorrow, "EEEE, MMMM d")}
          dateKey={tomorrowKey}
          jobs={jobs}
          properties={properties}
          employees={employees}
          accent="tomorrow"
          taps={taps}
        />
      </div>
    </div>
  );
}
