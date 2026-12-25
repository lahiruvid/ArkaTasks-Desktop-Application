"use client";

import { useState } from "react";
import { format } from "date-fns";
import { KrossbookingFacts } from "@/components/calendar/krossbooking-parts";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { dayDetails, type DayDetails } from "@/lib/day-details";
import { changesOf } from "@/lib/field-times";
import { computeJobCostsFromProperty } from "@/lib/job-costs";
import { isPlannedForAnotherDay, isRemovedFrom } from "@/lib/job-day";
import { dayText } from "@/lib/krossbooking-texts";
import { cn, formatCurrency, parseLocalDate } from "@/lib/utils";
import type { Job, Property } from "@/types/database";

const NOTE_SUGGESTIONS = [
  "Keys with reception",
  "Extra towels",
  "Early checkout",
  "Late checkout",
];

type NumberName = Exclude<keyof DayDetails, "notes">;

function Section({
  title,
  columns = 2,
  children,
}: {
  title: string;
  columns?: 2 | 3;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-2">
      <p className="text-sm font-semibold text-teal-800">{title}</p>
      <div
        className={cn(
          "grid gap-3",
          columns === 3 ? "grid-cols-3" : "grid-cols-2"
        )}
      >
        {children}
      </div>
    </section>
  );
}

function CostLine({ label, amount }: { label: string; amount: number }) {
  return (
    <div className="flex justify-between text-slate-600">
      <span>{label}</span>
      <span>{formatCurrency(amount)}</span>
    </div>
  );
}

/** What the linen and the extras of this day cost. */
function CostSummary({
  details,
  place,
}: {
  details: DayDetails;
  place: Property;
}) {
  const { linen_cost, extra_sheet_cost, product_cost } =
    computeJobCostsFromProperty(
      place,
      details.single_beds,
      details.double_beds,
      details
    );
  const lines: [string, number, number][] = [
    ["Letti singoli", details.single_beds, details.single_sheet_cost],
    ["Letti doppi", details.double_beds, details.double_sheet_cost],
    ["Cuscini extra", details.extra_pillows, details.pillow_cost],
  ];
  const hasPrices = lines.some(([, , price]) => price !== 0);
  return (
    <div className="space-y-1.5 rounded-lg border bg-slate-50 p-3 text-sm">
      <p className="text-sm font-semibold text-teal-800">Calcolo costi</p>
      {lines.map(([label, count, price]) => (
        <CostLine
          key={label}
          label={`${label} (${count} × ${formatCurrency(price)})`}
          amount={count * price}
        />
      ))}
      {!hasPrices && linen_cost > 0 ? (
        <CostLine label="Biancheria fissa (legacy)" amount={linen_cost} />
      ) : null}
      {extra_sheet_cost > 0 ? (
        <CostLine label="Costo lenzuola extra" amount={extra_sheet_cost} />
      ) : null}
      {product_cost > 0 ? (
        <CostLine label="Costo extra" amount={product_cost} />
      ) : null}
      <div className="mt-1 flex justify-between border-t pt-1.5 font-semibold text-slate-800">
        <span>Totale biancheria + extra</span>
        <span>
          {formatCurrency(linen_cost + extra_sheet_cost + product_cost)}
        </span>
      </div>
      <p className="pt-1 text-xs text-slate-700">
        Proprietario: {formatCurrency(details.owner_amount)} · Dipendente:{" "}
        {formatCurrency(details.employee_pay_amount)}
      </p>
    </div>
  );
}

type Beds = Pick<DayDetails, "single_beds" | "double_beds">;

export type DetailsTarget = {
  place: Property;
  /** The job of the day, also a cancelled one or one that is planned for another day */
  job: Job | undefined;
  /** What the row shows. The owner can have typed other beds than the saved ones. */
  beds: Beds;
};

function DetailsForm({
  target: { place, job, beds },
  day,
  onSave,
  onClose,
}: {
  target: DetailsTarget;
  day: string;
  onSave: (changes: Partial<DayDetails>) => void;
  onClose: () => void;
}) {
  // Only what the owner changes here is saved. A sync can bring a new price in the meantime.
  const [opened] = useState(() => dayDetails(job, place));
  const [details, setDetails] = useState<DayDetails>({ ...opened, ...beds });
  const set = (changes: Partial<DayDetails>) =>
    setDetails((all) => ({ ...all, ...changes }));

  const field = (
    name: NumberName,
    label: string,
    { isMoney = false, className = "" } = {}
  ) => (
    <div className={cn("space-y-1", className)}>
      <Label htmlFor={`detail-${name}`}>{label}</Label>
      <Input
        id={`detail-${name}`}
        type="number"
        step={isMoney ? "0.01" : undefined}
        min={0}
        value={details[name]}
        onChange={(e) => {
          const { value } = e.target;
          const typed = isMoney ? parseFloat(value) : parseInt(value, 10);
          set({ [name]: Math.max(0, typed || 0) });
        }}
      />
    </div>
  );
  const money = { isMoney: true };

  return (
    <div className="space-y-4">
      {job?.krossbooking ? (
        <KrossbookingFacts
          details={job.krossbooking}
          isRemoved={isRemovedFrom(job, day)}
          plannedFor={isPlannedForAnotherDay(job, day) ? dayText(job.date) : ""}
        />
      ) : null}
      <Section title="Beds and pillows">
        {field("single_beds", "Single beds")}
        {field("double_beds", "Double beds")}
        {field("pillow_covers_single", "Pillow per single bed")}
        {field("pillow_covers_double", "Pillow per double bed")}
        {field("extra_pillows", "Number of extra pillows", {
          className: "col-span-2",
        })}
      </Section>
      <Section title="Money (€)">
        {field("owner_amount", "Owner Pay (€)", money)}
        {field("employee_pay_amount", "Employee Pay (€)", money)}
        {field("other_cost", "Extra cost (€)", money)}
        {field("extra_sheet_cost", "Extra sheet cost (€)", money)}
      </Section>
      <Section title="Price per bed (€)" columns={3}>
        {field("single_sheet_cost", "Price per single bed", money)}
        {field("double_sheet_cost", "Price per double bed", money)}
        {field("pillow_cost", "Price per extra pillow", money)}
      </Section>

      <div className="space-y-2">
        <Label htmlFor="job-note">Note for cleaners</Label>
        <textarea
          id="job-note"
          rows={3}
          value={details.notes}
          onChange={(e) => set({ notes: e.target.value })}
          placeholder="e.g. Keys with reception, extra towels…"
          className="flex w-full rounded-md border border-input bg-white px-3 py-2 text-sm shadow-sm placeholder:text-slate-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <div className="flex flex-wrap gap-1.5">
          {NOTE_SUGGESTIONS.map((text) => (
            <button
              key={text}
              type="button"
              onClick={() => {
                const note = details.notes.trim();
                set({ notes: note ? `${note}, ${text}` : text });
              }}
              className="min-h-11 rounded-md border border-slate-300 bg-slate-50 px-3 text-sm text-slate-800 hover:border-teal-600 hover:bg-teal-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-9 coarse:min-h-11"
            >
              {text}
            </button>
          ))}
        </div>
      </div>

      <CostSummary details={details} place={place} />

      <div className="flex justify-end gap-2 pt-1">
        <Button type="button" variant="outline" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="button"
          onClick={() => onSave(changesOf(opened, details))}
        >
          Save details
        </Button>
      </div>
    </div>
  );
}

/** Everything that the owner can set for one place on one day. */
export function DayDetailsDialog({
  target,
  day,
  onSave,
  onClose,
}: {
  /** Null: the window is closed. */
  target: DetailsTarget | null;
  /** yyyy-MM-dd */
  day: string;
  onSave: (changes: Partial<DayDetails>) => void;
  onClose: () => void;
}) {
  const place = target?.place;
  return (
    <Dialog open={!!target} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Day details</DialogTitle>
          <DialogDescription>
            {[
              place?.name,
              place?.owner,
              format(parseLocalDate(day), "EEE, MMM d"),
            ]
              .filter(Boolean)
              .join(" · ")}
          </DialogDescription>
        </DialogHeader>
        {target ? (
          <DetailsForm
            key={target.place.id}
            target={target}
            day={day}
            onSave={onSave}
            onClose={onClose}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
