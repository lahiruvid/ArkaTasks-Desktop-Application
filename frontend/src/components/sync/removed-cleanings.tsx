"use client";

import { useEffect, useState } from "react";
import { CalendarX2, MessageCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cleaningDay, shiftDay } from "@/lib/cleaning-day";
import { dayText } from "@/lib/krossbooking-texts";
import {
  confirmRemovals,
  keepAsCleaned,
  notNeededMessage,
  removedCleanings,
  type RemovedCleaning,
} from "@/lib/removed-cleanings";
import { getSettings, readStoreSnapshot, SYNC_EVENT } from "@/lib/store";
import { firstName } from "@/lib/short-name";
import { openChats, toWhatsAppPhone } from "@/lib/whatsapp";

const names = new Intl.ListFormat("en-GB", { type: "conjunction" });
const BUTTON = "gap-1 bg-white px-2 text-xs";

function dayName(day: string): string {
  const today = cleaningDay();
  if (day === today) return "Today";
  return day === shiftDay(today, 1) ? "Tomorrow" : dayText(day);
}

function useRemovedCleanings(): RemovedCleaning[] {
  const [removed, setRemoved] = useState<RemovedCleaning[]>([]);
  useEffect(() => {
    const read = () => setRemoved(removedCleanings(readStoreSnapshot()));
    read();
    window.addEventListener(SYNC_EVENT, read);
    return () => window.removeEventListener(SYNC_EVENT, read);
  }, []);
  return removed;
}

function Removed({ cleaning }: { cleaning: RemovedCleaning }) {
  const { jobId, place, day, cleaners } = cleaning;
  const isPlanned = cleaners.length > 0;
  const team = names.format(cleaners.map((c) => firstName(c.name)));
  const canTell = cleaners.some((c) => toWhatsAppPhone(c.phone));
  const tell = () => {
    const { company_name } = getSettings();
    void openChats(
      cleaners.map(({ name, phone }) => ({
        name,
        phone,
        message: notNeededMessage(name, cleaning, company_name),
      }))
    );
  };
  return (
    <li className="space-y-1.5 py-2">
      <p className="break-words">
        <strong className="font-semibold">{place}</strong> · {dayName(day)}
      </p>
      <p title={cleaners.map((c) => c.name).join(", ")}>
        {isPlanned
          ? `${team} ${cleaners.length === 1 ? "was" : "were"} planned here. Tell them.`
          : "No cleaner was planned"}
      </p>
      {isPlanned ? (
        // Next to each other on a phone, below each other in the side menu
        <div className="grid grid-cols-[repeat(auto-fit,minmax(7rem,1fr))] gap-1.5">
          {canTell ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className={BUTTON}
              aria-label={`WhatsApp ${team} about ${place}`}
              onClick={tell}
            >
              <MessageCircle className="h-4 w-4 shrink-0" aria-hidden />
              WhatsApp
            </Button>
          ) : null}
          {day === cleaningDay() ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className={BUTTON}
              title="It stays in the plan and in the reports"
              onlineOnly
              onClick={() => keepAsCleaned(jobId)}
            >
              Already cleaned
            </Button>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

/** Cleanings that Krossbooking took off its list, until the owner says that he knows it. */
export function RemovedCleanings() {
  const removed = useRemovedCleanings();
  if (removed.length === 0) return null;
  return (
    <section
      role="alert"
      aria-labelledby="removed-title"
      className="rounded-xl border border-alarm-400 bg-alarm-50 px-3 pt-3 text-sm leading-snug text-slate-900"
    >
      <h2
        id="removed-title"
        className="flex items-start gap-2 font-bold text-alarm-800"
      >
        <CalendarX2 className="mt-0.5 h-5 w-5 shrink-0" aria-hidden />
        {removed.length === 1
          ? "Krossbooking removed 1 cleaning"
          : `Krossbooking removed ${removed.length} cleanings`}
      </h2>
      <ul className="divide-y divide-alarm-200">
        {removed.map((cleaning) => (
          <Removed key={cleaning.jobId} cleaning={cleaning} />
        ))}
      </ul>
      {/* In sight also when the list is longer than the space for it. */}
      <div className="sticky bottom-0 -mx-3 rounded-b-xl border-t border-alarm-200 bg-alarm-50 px-3 py-2">
        <Button
          type="button"
          size="sm"
          className="w-full"
          onlineOnly
          onClick={() => confirmRemovals(removed.map((c) => c.jobId))}
        >
          OK, I know
        </Button>
      </div>
    </section>
  );
}
