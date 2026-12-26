"use client";

import { useState } from "react";
import {
  BedTable,
  PayBoxes,
  PlaceBoxes,
} from "@/components/properties/place-boxes";
import { CostStrip } from "@/components/properties/place-costs";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { changesOf } from "@/lib/field-times";
import { isKrossbookingPlace } from "@/lib/job-day";
import {
  emptyPlaceForm,
  placeCosts,
  placeToForm,
  type PlaceForm,
} from "@/lib/place-form";
import { cn, formatCurrency } from "@/lib/utils";
import type { Owner, Property } from "@/types/database";

/** The buttons are below the part that scrolls, so outside of the form. */
const FORM_ID = "place-form";

/** With a mouse the boxes are lower than on a phone: then all of them fit on a small laptop. */
const BOX_HEIGHT =
  "sm:[&_:is(input,button)]:h-10 sm:short:[&_:is(input,button)]:h-9 coarse:[&_:is(input,button)]:h-11";

function SectionTitle({ children, note }: { children: string; note?: string }) {
  return (
    <h3 className="text-sm font-bold text-teal-800">
      {children}
      {note ? (
        <span className="ml-2 font-normal text-slate-600">{note}</span>
      ) : null}
    </h3>
  );
}

type PlaceWindowProps = {
  /** Missing: a new place */
  place?: Property;
  owners: Owner[];
  /** Only what the owner typed: a sync can bring a new price while the window is open. */
  onSave: (typed: Partial<PlaceForm>) => void;
  onClose: () => void;
};

function PlaceWindow({ place, owners, onSave, onClose }: PlaceWindowProps) {
  const [opened] = useState(() =>
    place ? placeToForm(place) : emptyPlaceForm()
  );
  const [form, setForm] = useState(opened);
  const costs = placeCosts(form, place);
  const canSave = [form.owner, form.name, form.size].every((text) =>
    text.trim()
  );
  const boxes = {
    form,
    onChange: (changes: Partial<PlaceForm>) =>
      setForm((all) => ({ ...all, ...changes })),
  };
  return (
    <DialogContent className="max-w-2xl sm:max-h-[calc(100vh-1rem)]">
      <DialogHeader>
        <DialogTitle>{place ? "Edit property" : "Add property"}</DialogTitle>
        <DialogDescription>
          Owner, name and size are needed to save.
        </DialogDescription>
      </DialogHeader>
      <form
        id={FORM_ID}
        className={cn("space-y-3 sm:short:space-y-2", BOX_HEIGHT)}
        onSubmit={(e) => {
          e.preventDefault();
          onSave(changesOf(opened, form));
        }}
      >
        {place && isKrossbookingPlace(place) ? (
          <p className="rounded-lg border border-kross-200 bg-kross-50 px-3 py-2 text-sm text-kross-800">
            This place comes from Krossbooking. What you change here stays: a
            sync does not touch it. New jobs start with these beds.
          </p>
        ) : null}
        <PlaceBoxes {...boxes} owners={owners} />
        <section className="space-y-2 border-t pt-3 sm:short:pt-2">
          <SectionTitle note="The price of one bed has sheets and pillows in it.">
            Beds, pillows and prices
          </SectionTitle>
          <BedTable {...boxes} costs={costs} />
        </section>
        <section className="space-y-2 border-t pt-3 sm:short:pt-2">
          <SectionTitle>Pay and extras for one clean</SectionTitle>
          <PayBoxes {...boxes} />
        </section>
      </form>
      {/* On a phone the bed table has the calculation, next to each kind of bed. */}
      <DialogFooter className="hidden border-teal-200 bg-teal-50/60 py-2 text-xs sm:block">
        <CostStrip costs={costs} />
      </DialogFooter>
      <DialogFooter className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 bg-slate-50">
        <p className="text-sm text-slate-700">
          Totale biancheria + extra{" "}
          <strong className="text-base tabular-nums text-slate-900">
            {formatCurrency(costs.total)}
          </strong>
        </p>
        <div className="ml-auto flex gap-2">
          <Button
            type="button"
            variant="outline"
            className="sm:h-10 coarse:h-11"
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            form={FORM_ID}
            className="sm:h-10 coarse:h-11"
            onlineOnly
            disabled={!canSave}
          >
            {place ? "Save changes" : "Add property"}
          </Button>
        </div>
      </DialogFooter>
    </DialogContent>
  );
}

/** A place that is changed, or a new one */
export type PlaceTarget = Property | "new";

/** The window to add a place, and to change one. */
export function PlaceDialog({
  target,
  ...props
}: Omit<PlaceWindowProps, "place"> & {
  /** Null: the window is closed. */
  target: PlaceTarget | null;
}) {
  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => !open && props.onClose()}
    >
      {target ? (
        <PlaceWindow {...props} place={target === "new" ? undefined : target} />
      ) : null}
    </Dialog>
  );
}
