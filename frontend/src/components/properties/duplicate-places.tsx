"use client";

import { useState } from "react";
import { CopyCheck } from "lucide-react";
import { cleaningDay } from "@/lib/cleaning-day";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { pullFromCloud } from "@/lib/cloud-sync";
import {
  mergeDuplicatePlaces,
  type DuplicateGroup,
} from "@/lib/duplicate-places";
import { isKrossbookingPlace } from "@/lib/job-day";
import type { Property } from "@/types/database";

function CopyLine({
  place,
  keep,
}: {
  place: Property;
  /** The place that stays. */
  keep: Property;
}) {
  const facts = [
    ...(place.name === keep.name ? [] : [`“${place.name}”`]),
    place.address || "no address",
    place.owner || "no owner",
    `${place.single_beds} single, ${place.double_beds} double`,
    isKrossbookingPlace(place) ? "from Krossbooking" : "added by you",
  ];
  return (
    <li className="text-sm text-slate-700">
      <strong className="font-semibold text-slate-900">
        {place === keep ? "Stays: " : "Goes into it: "}
      </strong>
      {facts.join(" · ")}
    </li>
  );
}

/** Tells the owner that places are there twice, and merges the ones he confirms. */
export function DuplicatePlaces({ groups }: { groups: DuplicateGroup[] }) {
  const [open, setOpen] = useState(false);
  const [skipped, setSkipped] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  if (groups.length === 0) return null;

  const chosen = groups.filter((g) => !skipped.includes(g.keep.id));
  const show = () => {
    // Only the same name can also be two different places: the owner ticks those himself.
    setSkipped(groups.filter((g) => !g.isSure).map((g) => g.keep.id));
    setOpen(true);
  };
  const toggle = (id: string) =>
    setSkipped((ids) =>
      ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id]
    );
  const merge = async () => {
    setBusy(true);
    try {
      // The newest data first: another device can have changed these places.
      await pullFromCloud();
      mergeDuplicatePlaces(chosen, cleaningDay());
      setOpen(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <section
        aria-label="Places that look the same"
        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4"
      >
        <p className="flex items-center gap-2 text-base font-semibold text-amber-950">
          <CopyCheck className="h-5 w-5 shrink-0" aria-hidden />
          {groups.length === 1
            ? "1 place is here more than once"
            : `${groups.length} places are here more than once`}
        </p>
        <Button type="button" onClick={show}>
          Look and merge
        </Button>
      </section>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Merge places that are the same</DialogTitle>
            <DialogDescription>
              Tick the ones that are really one place. Its jobs, cleaners, beds
              and prices stay. The copy is put away, nothing is deleted.
            </DialogDescription>
          </DialogHeader>
          <ul className="space-y-3">
            {groups.map(({ keep, others }) => (
              <li key={keep.id} className="rounded-lg border p-3">
                <label className="flex min-h-11 items-center gap-3 text-base font-bold text-slate-900">
                  <input
                    type="checkbox"
                    className="h-5 w-5 shrink-0 accent-teal-700"
                    checked={!skipped.includes(keep.id)}
                    onChange={() => toggle(keep.id)}
                  />
                  <span className="min-w-0 break-words">{keep.name}</span>
                </label>
                <ul className="space-y-1 pl-8">
                  <CopyLine place={keep} keep={keep} />
                  {others.map((place) => (
                    <CopyLine key={place.id} place={place} keep={keep} />
                  ))}
                </ul>
              </li>
            ))}
          </ul>
          <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
            <Button
              type="button"
              variant="outline"
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              onlineOnly
              disabled={busy || chosen.length === 0}
              onClick={() => void merge()}
            >
              {chosen.length === 0
                ? "Tick a place first"
                : `Merge ${chosen.length} ${chosen.length === 1 ? "place" : "places"}`}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
