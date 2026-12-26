import { BedDouble, BedSingle, Cloud, type LucideIcon } from "lucide-react";
import { howText } from "@/components/properties/place-costs";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SearchPicker } from "@/components/ui/search-picker";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type {
  CostLine,
  NumberName,
  PlaceCosts,
  PlaceForm,
} from "@/lib/place-form";
import { sizeChoices } from "@/lib/property-sizes";
import { cn, formatCurrency } from "@/lib/utils";
import type { Owner, PropertySize } from "@/types/database";

type NumberBox = {
  name: NumberName;
  label: string;
  isMoney?: boolean;
  required?: boolean;
};

type BedRow = {
  title: string;
  icon: LucideIcon;
  costOf: (costs: PlaceCosts) => CostLine;
  count: NumberBox;
  /** An extra pillow has no pillows of its own. */
  pillows?: NumberBox;
  price: NumberBox;
};

const BED_ROWS: BedRow[] = [
  {
    title: "Single bed",
    icon: BedSingle,
    costOf: (costs) => costs.singleBeds,
    count: { name: "single_beds", label: "Single beds", required: true },
    pillows: {
      name: "pillow_covers_single",
      label: "Pillows per single",
      required: true,
    },
    price: {
      name: "single_sheet_cost",
      label: "Price per single bed",
      isMoney: true,
    },
  },
  {
    title: "Double bed",
    icon: BedDouble,
    costOf: (costs) => costs.doubleBeds,
    count: { name: "double_beds", label: "Double beds", required: true },
    pillows: {
      name: "pillow_covers_double",
      label: "Pillows per double",
      required: true,
    },
    price: {
      name: "double_sheet_cost",
      label: "Price per double bed",
      isMoney: true,
    },
  },
  {
    title: "Extra pillow",
    icon: Cloud,
    costOf: (costs) => costs.extraPillows,
    count: { name: "extra_pillows", label: "Extra pillows" },
    price: {
      name: "pillow_cost",
      label: "Price per extra pillow",
      isMoney: true,
    },
  },
];

const PAY_BOXES: NumberBox[] = [
  { name: "owner_amount", label: "Owner pay", isMoney: true, required: true },
  {
    name: "employee_pay_amount",
    label: "Employee pay",
    isMoney: true,
    required: true,
  },
  { name: "product_cost", label: "Extra cost", isMoney: true },
  { name: "extra_sheet_cost", label: "Extra sheet cost", isMoney: true },
];

type FormProps = {
  form: PlaceForm;
  onChange: (changes: Partial<PlaceForm>) => void;
};

const idOf = (name: keyof PlaceForm) => `place-${name}`;

/** Nobody changes a price cent by cent. */
const NO_ARROWS =
  "[appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none";
/** The arrows show up over the box, and take no room from the number. */
const ARROWS =
  "relative [&::-webkit-inner-spin-button]:absolute [&::-webkit-inner-spin-button]:inset-y-0 [&::-webkit-inner-spin-button]:right-1 [&::-webkit-inner-spin-button]:my-auto";

function NumberInput({
  box: { name, isMoney, required },
  form,
  onChange,
  className,
}: FormProps & { box: NumberBox; className?: string }) {
  return (
    <Input
      id={idOf(name)}
      type="number"
      inputMode={isMoney ? "decimal" : "numeric"}
      step={isMoney ? "0.01" : undefined}
      min="0"
      value={form[name]}
      onChange={(e) => onChange({ [name]: e.target.value })}
      required={required}
      className={cn("tabular-nums", isMoney ? NO_ARROWS : ARROWS, className)}
    />
  );
}

/** Whose place it is, its name, size and address */
export function PlaceBoxes({
  form,
  onChange,
  owners,
}: FormProps & { owners: Owner[] }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <div className="space-y-1.5">
        <Label htmlFor={idOf("owner")}>Owner</Label>
        <SearchPicker
          id={idOf("owner")}
          label="Owner"
          placeholder="Select owner"
          value={owners.find((o) => o.name === form.owner)?.id ?? ""}
          onChange={(id) =>
            onChange({ owner: owners.find((o) => o.id === id)?.name ?? "" })
          }
          items={owners}
        />
        {owners.length === 0 ? (
          <p className="text-xs text-amber-800">
            Add an owner first (Owners button).
          </p>
        ) : null}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={idOf("name")}>Place name</Label>
        <Input
          id={idOf("name")}
          value={form.name}
          onChange={(e) => onChange({ name: e.target.value })}
          autoComplete="off"
          required
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={idOf("size")}>Size</Label>
        <Select
          value={form.size || undefined}
          onValueChange={(size) => onChange({ size: size as PropertySize })}
        >
          <SelectTrigger id={idOf("size")}>
            <SelectValue placeholder="Select size" />
          </SelectTrigger>
          <SelectContent>
            {sizeChoices(form.size).map((size) => (
              <SelectItem key={size} value={size}>
                {size}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <div className="space-y-1.5 sm:col-span-3">
        <Label htmlFor={idOf("address")}>Address</Label>
        <Input
          id={idOf("address")}
          value={form.address}
          onChange={(e) => onChange({ address: e.target.value })}
          autoComplete="off"
        />
      </div>
    </div>
  );
}

/** One line for each kind of bed. On a phone the boxes are below its name. */
export function BedTable({
  form,
  onChange,
  costs,
}: FormProps & { costs: PlaceCosts }) {
  const columns =
    "sm:grid-cols-[minmax(0,1fr)_5.75rem_5.75rem_6.75rem_5.5rem] sm:gap-x-2.5";
  return (
    <div className="space-y-4 sm:space-y-2 sm:short:space-y-1">
      <div
        aria-hidden
        className={cn(
          "hidden text-center text-xs font-semibold text-slate-600 sm:grid",
          columns
        )}
      >
        <span className="col-start-2">How many</span>
        <span>Pillows each</span>
        <span>Price each (€)</span>
        <span className="text-right">Total</span>
      </div>
      {BED_ROWS.map(({ title, icon: Icon, costOf, count, pillows, price }) => (
        <div
          key={title}
          className={cn(
            "grid grid-cols-3 items-end gap-x-3 gap-y-1.5 sm:items-center",
            columns
          )}
        >
          <span className="order-[-2] flex items-center gap-2 whitespace-nowrap text-sm font-semibold text-slate-900 sm:order-none">
            <Icon className="h-5 w-5 shrink-0 text-teal-700" aria-hidden />
            {title}
          </span>
          {[count, pillows, price].map((box) =>
            box ? (
              <div key={box.name} className="flex flex-col gap-1.5">
                <Label htmlFor={idOf(box.name)} className="text-xs sm:sr-only">
                  {box.label}
                </Label>
                <NumberInput
                  box={box}
                  form={form}
                  onChange={onChange}
                  className="text-center"
                />
              </div>
            ) : (
              <span
                key="none"
                aria-hidden
                className="invisible text-center text-slate-400 sm:visible"
              >
                –
              </span>
            )
          )}
          <span className="order-[-1] col-span-2 text-right text-sm tabular-nums sm:order-none sm:col-span-1">
            <span className="text-slate-600 sm:hidden">
              {howText(costOf(costs))}{" "}
            </span>
            <span className="font-semibold text-slate-900">
              {formatCurrency(costOf(costs).total)}
            </span>
          </span>
        </div>
      ))}
    </div>
  );
}

/** What the owner pays, what the cleaners get, and the extras */
export function PayBoxes(props: FormProps) {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {PAY_BOXES.map((box) => (
        <div key={box.name} className="flex flex-col gap-1.5">
          <Label htmlFor={idOf(box.name)}>{box.label}</Label>
          <div className="relative">
            <NumberInput {...props} box={box} className="pr-8 text-right" />
            <span
              aria-hidden
              className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-slate-500"
            >
              €
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}
