"use client";

import { useState } from "react";
import { Building2, CheckCircle2, LogOut, MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { ProgressBar } from "@/components/ui/progress-bar";
import type { EmployeeApartment, EmployeeHome } from "@/lib/auth";
import { cn, formatDate } from "@/lib/utils";
import { toWhatsAppPhone } from "@/lib/whatsapp";
import { requestMarkClean } from "@/components/employee/employee-api";

/** wa.me link with the "I have cleaned this place" text. No number -> WhatsApp asks for a contact. */
function cleanedMessageUrl(
  home: EmployeeHome,
  place: EmployeeApartment,
  date: string
): string {
  const text =
    `I have cleaned this place: ${place.name}` +
    (date ? ` (${formatDate(date)})` : "") +
    `. ${home.name}. Photos follow.`;
  const phone = toWhatsAppPhone(home.notifyWhatsapp);
  return `https://wa.me/${phone ?? ""}?text=${encodeURIComponent(text)}`;
}

function PlaceCard({
  place,
  href,
  done,
  onMark,
}: {
  place: EmployeeApartment;
  href: string;
  done: boolean;
  onMark: () => void;
}) {
  return (
    <li
      className={cn(
        "rounded-xl border p-4 shadow-sm",
        done ? "border-emerald-300 bg-emerald-50" : "bg-white"
      )}
    >
      <div className="flex items-start gap-3">
        <span
          aria-hidden
          className={cn(
            "flex h-11 w-11 shrink-0 items-center justify-center rounded-lg",
            done
              ? "bg-emerald-100 text-emerald-800"
              : "bg-orange-50 text-orange-700"
          )}
        >
          {done ? (
            <CheckCircle2 className="h-6 w-6" />
          ) : (
            <Building2 className="h-6 w-6" />
          )}
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="break-words text-lg font-bold leading-snug text-slate-900">
            {place.name}
          </h2>
          {done ? (
            <p className="text-sm font-semibold text-emerald-800">Cleaned</p>
          ) : null}
          {/* Later: check-in time and map link go here. EmployeeApartment only
              has apartmentId and name today (public.employee_home). */}
        </div>
      </div>

      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        onClick={onMark}
        aria-label={
          done
            ? `${place.name}: cleaned. Open WhatsApp again`
            : `Mark cleaned: ${place.name}`
        }
        className={cn(
          "mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-lg px-4 py-3 text-base font-semibold",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
          done
            ? "border border-emerald-300 bg-white text-emerald-800 active:bg-emerald-100"
            : "bg-primary text-primary-foreground shadow-sm active:bg-primary/90"
        )}
      >
        <MessageCircle className="h-5 w-5" aria-hidden />
        {done ? "Open WhatsApp again" : "Mark cleaned"}
      </a>
    </li>
  );
}

export function EmployeeTiles({
  home,
  onSignOut,
}: {
  home: EmployeeHome;
  onSignOut: () => void;
}) {
  const [which, setWhich] = useState<"today" | "tomorrow">("today");
  const [cleaned, setCleaned] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);

  const date = which === "today" ? home.todayDate : home.tomorrowDate;
  const apartments = which === "today" ? home.today : home.tomorrow;
  const isDone = (place: EmployeeApartment) =>
    !!cleaned[`${date}:${place.apartmentId}`];
  const doneCount = apartments.filter(isDone).length;

  // The button is a link to WhatsApp, so the phone opens it straight from the tap
  // (no pop-up blocker). The clean is recorded in the same tap; keepalive lets the
  // request finish while WhatsApp is in front.
  const record = (place: EmployeeApartment) => {
    const key = `${date}:${place.apartmentId}`;
    setError(null);
    setCleaned((current) => ({ ...current, [key]: true }));
    requestMarkClean(place.apartmentId, date).catch((e: unknown) => {
      setCleaned((current) => ({ ...current, [key]: false }));
      setError(
        e instanceof Error ? e.message : "Could not mark this apartment clean."
      );
    });
  };

  const days = [
    { key: "today", label: "Today", count: home.today.length },
    { key: "tomorrow", label: "Tomorrow", count: home.tomorrow.length },
  ] as const;

  return (
    <div className="min-h-screen bg-slate-50">
      <div className="mx-auto flex min-h-screen w-full max-w-lg flex-col px-4 py-6">
        <header className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm text-slate-600">
              {date ? formatDate(date) : ""}
            </p>
            <h1 className="break-words text-2xl font-black tracking-tight text-slate-900">
              {home.name}
            </h1>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="shrink-0 gap-1.5"
            onClick={onSignOut}
          >
            <LogOut className="h-4 w-4" aria-hidden />
            Sign out
          </Button>
        </header>

        <div
          role="group"
          aria-label="Day"
          className="mt-5 grid grid-cols-2 gap-1 rounded-xl bg-slate-200 p-1"
        >
          {days.map((d) => {
            const active = which === d.key;
            return (
              <button
                key={d.key}
                type="button"
                aria-pressed={active}
                onClick={() => setWhich(d.key)}
                className={cn(
                  "flex min-h-12 items-center justify-center gap-2 rounded-lg px-2 text-base font-semibold",
                  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  active
                    ? "bg-white text-slate-900 shadow-sm"
                    : "text-slate-700"
                )}
              >
                {d.label}
                <span
                  className={cn(
                    "min-w-6 rounded-full px-1.5 py-0.5 text-center text-sm tabular-nums",
                    active ? "bg-primary text-primary-foreground" : "bg-white"
                  )}
                >
                  {d.count}
                </span>
              </button>
            );
          })}
        </div>

        {apartments.length > 0 ? (
          <div className="mt-5">
            <p
              className="text-base font-semibold text-slate-900"
              aria-live="polite"
            >
              {doneCount} of {apartments.length} done
            </p>
            <ProgressBar
              className="mt-2"
              done={doneCount}
              total={apartments.length}
              label={`Places cleaned ${which}`}
            />
            <p className="mt-3 text-sm text-slate-600">
              Tap Mark cleaned when a place is ready. WhatsApp opens so you can
              send the photos.
            </p>
          </div>
        ) : null}

        {error ? (
          <Notice tone="error" className="mt-4">
            {error}
          </Notice>
        ) : null}

        <section className="mt-4 flex-1" aria-label="Apartments to clean">
          {apartments.length === 0 ? (
            <div className="rounded-xl border bg-white px-4 py-10 text-center text-base text-slate-600 shadow-sm">
              No apartments to clean {which}.
            </div>
          ) : (
            <ul className="grid grid-cols-1 gap-3">
              {apartments.map((place) => (
                <PlaceCard
                  key={place.apartmentId}
                  place={place}
                  href={cleanedMessageUrl(home, place, date)}
                  done={isDone(place)}
                  onMark={() => record(place)}
                />
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
