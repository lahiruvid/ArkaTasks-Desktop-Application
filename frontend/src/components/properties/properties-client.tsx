"use client";

import { useCallback, useEffect, useState } from "react";
import { Archive, Pencil, Plus, Trash2, Users } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { DuplicatePlaces } from "@/components/properties/duplicate-places";
import {
  findDuplicatePlaces,
  type DuplicateGroup,
} from "@/lib/duplicate-places";
import { isKrossbookingPlace } from "@/lib/job-day";
import { formatCurrency } from "@/lib/utils";
import {
  addOwner,
  addProperty,
  archiveProperty,
  createId,
  getActiveProperties,
  getOwners,
  readStoreSnapshot,
  removeOwner,
  SYNC_EVENT,
  unarchiveProperty,
  updateOwnerWhatsapp,
  updateProperty,
} from "@/lib/store";
import type { Owner, Property, PropertySize } from "@/types/database";

/** Options shown in Add/Edit Property (new properties cannot pick legacy Doppia). */
const PROPERTY_SIZES: PropertySize[] = [
  "Monolocale",
  "Bilocale",
  "Trilocale",
  "Quadrilocale",
  "Quadrilocale +",
];

/** Still valid in saved data so existing client properties keep their size. */
const LEGACY_PROPERTY_SIZES: PropertySize[] = ["Doppia"];

const KNOWN_PROPERTY_SIZES: PropertySize[] = [
  ...PROPERTY_SIZES,
  ...LEGACY_PROPERTY_SIZES,
];

type FormState = {
  owner: string;
  name: string;
  address: string;
  size: PropertySize;
  single_beds: string;
  double_beds: string;
  pillow_covers_single: string;
  pillow_covers_double: string;
  extra_pillows: string;
  owner_amount: string;
  employee_pay_amount: string;
  single_sheet_cost: string;
  double_sheet_cost: string;
  extra_sheet_cost: string;
  pillow_cost: string;
  product_cost: string;
};

const emptyForm = (): FormState => ({
  owner: "",
  name: "",
  address: "",
  size: "",
  single_beds: "",
  double_beds: "",
  pillow_covers_single: "1",
  pillow_covers_double: "2",
  extra_pillows: "0",
  owner_amount: "",
  employee_pay_amount: "",
  single_sheet_cost: "",
  double_sheet_cost: "",
  extra_sheet_cost: "",
  pillow_cost: "",
  product_cost: "",
});

function productCostFromProperty(p: Property): number {
  if (p.product_cost !== undefined && p.product_cost !== null) {
    return Number(p.product_cost) || 0;
  }
  if (p.other_cost !== undefined && p.other_cost !== null) {
    return Number(p.other_cost) || 0;
  }
  return (p.extra_costs ?? []).reduce((s, c) => s + (Number(c.amount) || 0), 0);
}

function ownerAmountOf(p: Property): number {
  return Number(p.owner_amount ?? p.amount) || 0;
}

function employeePayOf(p: Property): number {
  if (p.employee_pay_amount !== undefined && p.employee_pay_amount !== null) {
    return Number(p.employee_pay_amount) || 0;
  }
  return ownerAmountOf(p);
}

function propertyToForm(p: Property): FormState {
  return {
    owner: p.owner,
    name: p.name,
    address: p.address ?? "",
    size: (KNOWN_PROPERTY_SIZES.includes(p.size as PropertySize)
      ? p.size
      : "") as PropertySize,
    single_beds: String(p.single_beds ?? 0),
    double_beds: String(p.double_beds ?? 0),
    pillow_covers_single: String(p.pillow_covers_single ?? 0),
    pillow_covers_double: String(p.pillow_covers_double ?? 0),
    extra_pillows: String(p.extra_pillows ?? 0),
    owner_amount: String(ownerAmountOf(p)),
    employee_pay_amount: String(employeePayOf(p)),
    single_sheet_cost: String(p.single_sheet_cost ?? 0),
    double_sheet_cost: String(p.double_sheet_cost ?? 0),
    extra_sheet_cost: String(p.extra_sheet_cost ?? 0),
    pillow_cost: String(p.pillow_cost ?? 0),
    product_cost: String(productCostFromProperty(p)),
  };
}

function formToProperty(
  form: FormState,
  id: string,
  existing?: Property | null
): Property {
  const single = parseInt(form.single_beds, 10) || 0;
  const dbl = parseInt(form.double_beds, 10) || 0;
  const pillowCoversSingle = parseInt(form.pillow_covers_single, 10) || 0;
  const pillowCoversDouble = parseInt(form.pillow_covers_double, 10) || 0;
  const extraPillows = parseInt(form.extra_pillows, 10) || 0;
  const singleSheet = parseFloat(form.single_sheet_cost) || 0;
  const doubleSheet = parseFloat(form.double_sheet_cost) || 0;
  const extraSheet = parseFloat(form.extra_sheet_cost) || 0;
  const pillow = parseFloat(form.pillow_cost) || 0;
  const product = parseFloat(form.product_cost) || 0;
  const ownerAmount = parseFloat(form.owner_amount) || 0;
  const employeePay = parseFloat(form.employee_pay_amount) || 0;
  return {
    id,
    owner: form.owner.trim(),
    name: form.name.trim(),
    address: form.address.trim(),
    size: form.size,
    single_beds: single,
    double_beds: dbl,
    beds: single + dbl,
    pillow_covers_single: pillowCoversSingle,
    pillow_covers_double: pillowCoversDouble,
    extra_pillows: extraPillows,
    owner_amount: ownerAmount,
    employee_pay_amount: employeePay,
    amount: ownerAmount,
    single_sheet_cost: singleSheet,
    double_sheet_cost: doubleSheet,
    extra_sheet_cost: extraSheet,
    pillow_cost: pillow,
    // Keep labeled extras on edit; product_cost stays the flat extra cost
    extra_costs: existing?.extra_costs ?? [],
    other_cost: product,
    // pillow_cost = per extra pillow only
    bedsheet_cost:
      single * singleSheet + dbl * doubleSheet + extraPillows * pillow,
    product_cost: product,
  };
}

type NumberKey = Exclude<
  keyof FormState,
  "owner" | "name" | "address" | "size"
>;

function FormSection({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <fieldset className="rounded-lg border border-slate-200 p-3 pt-1">
      <legend className="px-1 text-sm font-semibold text-teal-800">
        {title}
      </legend>
      {children}
    </fieldset>
  );
}

/** Under the name of a place: where it comes from, and its address. */
function SourceBadges({ place }: { place: Property }) {
  const fromKrossbooking = isKrossbookingPlace(place);
  if (!fromKrossbooking && !place.address) return null;
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 pt-1">
      {fromKrossbooking ? (
        <Badge
          variant="outline"
          className="border-kross-200 bg-kross-50 text-kross-800"
        >
          Krossbooking
        </Badge>
      ) : null}
      {place.address ? (
        <span className="text-xs font-normal text-slate-600">
          {place.address}
        </span>
      ) : null}
    </span>
  );
}

function NumberField({
  id,
  label,
  value,
  onChange,
  money = false,
  required = false,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  money?: boolean;
  required?: boolean;
}) {
  return (
    <div className="flex flex-col justify-end space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="number"
        inputMode={money ? "decimal" : "numeric"}
        step={money ? "0.01" : undefined}
        min="0"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        required={required}
      />
    </div>
  );
}

/** Phone layout of one table row: the same values, no sideways scrolling. */
function PlaceCard({ place, onEdit }: { place: Property; onEdit: () => void }) {
  const details: [string, string][] = [
    ["Beds", `${place.single_beds} single, ${place.double_beds} double`],
    [
      "Pillows per bed",
      `${place.pillow_covers_single ?? 0} single, ${place.pillow_covers_double ?? 0} double`,
    ],
    ["Owner pay", formatCurrency(ownerAmountOf(place))],
    ["Employee pay", formatCurrency(employeePayOf(place))],
    [
      "Sheets",
      `${formatCurrency(place.single_sheet_cost || 0)} single, ${formatCurrency(place.double_sheet_cost || 0)} double`,
    ],
    ["Extra pillow", formatCurrency(place.pillow_cost || 0)],
    ["Extra cost", formatCurrency(productCostFromProperty(place))],
  ];
  return (
    <li className="rounded-xl border bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="break-words font-semibold text-slate-900">
            {place.name}
          </h2>
          <SourceBadges place={place} />
          <p className="text-sm text-slate-600">
            {[place.owner, place.size].filter(Boolean).join(" · ") || "—"}
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="shrink-0 gap-1"
          onClick={onEdit}
          aria-label={`Edit ${place.name}`}
        >
          <Pencil className="h-4 w-4" aria-hidden />
          Edit
        </Button>
      </div>
      <dl className="mt-3 space-y-1 border-t pt-3 text-sm">
        {details.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3">
            <dt className="text-slate-600">{label}</dt>
            <dd className="text-right font-medium text-slate-900">{value}</dd>
          </div>
        ))}
      </dl>
    </li>
  );
}

export function PropertiesClient() {
  const [items, setItems] = useState<Property[]>([]);
  const [owners, setOwners] = useState<Owner[]>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [removeId, setRemoveId] = useState("");
  const [ownersOpen, setOwnersOpen] = useState(false);
  const [newOwnerName, setNewOwnerName] = useState("");
  const [newOwnerWhatsapp, setNewOwnerWhatsapp] = useState("");
  const [form, setForm] = useState<FormState>(emptyForm);
  const [archived, setArchived] = useState<Property[]>([]);
  const [duplicates, setDuplicates] = useState<DuplicateGroup[]>([]);

  const sync = useCallback(() => {
    setItems(getActiveProperties());
    setOwners(getOwners());
    const data = readStoreSnapshot();
    // A merged copy lives on in the place it went into: nothing to restore.
    setArchived(data.properties.filter((p) => p.archived && !p.merged_into));
    setDuplicates(findDuplicatePlaces(data));
  }, []);

  useEffect(() => {
    sync();
    window.addEventListener(SYNC_EVENT, sync);
    return () => window.removeEventListener(SYNC_EVENT, sync);
  }, [sync]);

  const openAdd = () => {
    setEditingId(null);
    setForm(emptyForm());
    setFormOpen(true);
  };

  const openEdit = (p: Property) => {
    setEditingId(p.id);
    setForm(propertyToForm(p));
    setFormOpen(true);
  };

  const editing = items.find((p) => p.id === editingId);

  const field = (key: NumberKey) => ({
    id: `place-${key}`,
    value: form[key],
    onChange: (value: string) => setForm({ ...form, [key]: value }),
  });

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.owner.trim() || !form.name.trim()) return;
    if (editingId) {
      const existing = readStoreSnapshot().properties.find(
        (p) => p.id === editingId
      );
      updateProperty(editingId, formToProperty(form, editingId, existing));
    } else {
      addProperty(formToProperty(form, createId("p")));
    }
    setFormOpen(false);
    setEditingId(null);
    setForm(emptyForm());
    sync();
  };

  const handleRemove = () => {
    if (!removeId) return;
    archiveProperty(removeId);
    setRemoveId("");
    setRemoveOpen(false);
    sync();
  };

  const handleAddOwner = () => {
    if (!newOwnerName.trim()) return;
    const ok = addOwner(newOwnerName, newOwnerWhatsapp);
    if (!ok) {
      window.alert("That owner name already exists.");
      return;
    }
    setNewOwnerName("");
    setNewOwnerWhatsapp("");
    sync();
  };

  const handleRemoveOwner = (id: string) => {
    const result = removeOwner(id);
    if (!result.ok && result.reason === "in_use") {
      window.alert(
        "This owner still has properties. Change or clear the owner on those places first."
      );
      return;
    }
    sync();
  };

  const [ownerWhatsappDrafts, setOwnerWhatsappDrafts] = useState<
    Record<string, string>
  >({});

  const ownerWhatsappValue = (o: Owner) =>
    ownerWhatsappDrafts[o.id] !== undefined
      ? ownerWhatsappDrafts[o.id]
      : (o.whatsapp ?? "");

  const saveOwnerWhatsapp = (id: string) => {
    const value =
      ownerWhatsappDrafts[id] !== undefined
        ? ownerWhatsappDrafts[id]
        : (owners.find((o) => o.id === id)?.whatsapp ?? "");
    updateOwnerWhatsapp(id, value);
    setOwnerWhatsappDrafts((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    sync();
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Properties"
        description="The places you clean, with beds and prices. Archived places stay in past schedules and reports."
        actions={
          <>
            <Button onClick={openAdd} className="gap-2">
              <Plus className="h-4 w-4" aria-hidden />
              Add property
            </Button>
            <Button
              variant="outline"
              onClick={() => setOwnersOpen(true)}
              className="gap-2"
            >
              <Users className="h-4 w-4" aria-hidden />
              Owners
            </Button>
            <Button
              variant="outline"
              onClick={() => setRemoveOpen(true)}
              className="gap-2 text-red-700"
              disabled={items.length === 0}
            >
              <Archive className="h-4 w-4" aria-hidden />
              Archive place
            </Button>
          </>
        }
      />

      <DuplicatePlaces groups={duplicates} />

      {items.length === 0 ? (
        <div className="rounded-xl border border-dashed bg-white p-10 text-center text-slate-600">
          No properties yet. Add owners, then add your places.
        </div>
      ) : (
        <>
          <ul className="space-y-3 md:hidden">
            {items.map((p) => (
              <PlaceCard key={p.id} place={p} onEdit={() => openEdit(p)} />
            ))}
          </ul>
          <div className="hidden overflow-x-auto rounded-xl border bg-white shadow-sm md:block">
            <table className="w-full min-w-[960px] text-sm">
              <thead>
                <tr className="border-b bg-slate-100">
                  {[
                    "Place",
                    "Size",
                    "Owner",
                    "Single",
                    "Double",
                    "Pillow /S",
                    "Pillow /D",
                    "Owner pay €",
                    "Emp pay €",
                    "Sheet S",
                    "Sheet D",
                    "Pillow €",
                    "Extra",
                    "Edit",
                  ].map((h) => (
                    <th
                      key={h}
                      scope="col"
                      className={
                        h === "Edit"
                          ? "sticky right-0 z-10 bg-slate-100 px-3 py-3 text-right font-semibold text-slate-700 whitespace-nowrap"
                          : "px-3 py-3 text-left font-semibold text-slate-700 whitespace-nowrap"
                      }
                    >
                      {h === "Edit" ? <span className="sr-only">Edit</span> : h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {items.map((p, i) => (
                  <tr
                    key={p.id}
                    className={
                      i % 2 === 1
                        ? "group border-b bg-slate-50/50 hover:bg-slate-50"
                        : "group border-b bg-white hover:bg-slate-50"
                    }
                  >
                    <td className="px-3 py-3 font-medium text-slate-800 whitespace-nowrap">
                      {p.name}
                      <SourceBadges place={p} />
                    </td>
                    <td className="px-3 py-3 text-slate-700 whitespace-nowrap">
                      {p.size || "—"}
                    </td>
                    <td className="px-3 py-3 text-slate-700 whitespace-nowrap">
                      {p.owner || "—"}
                    </td>
                    <td className="px-3 py-3 text-slate-700">
                      {p.single_beds}
                    </td>
                    <td className="px-3 py-3 text-slate-700">
                      {p.double_beds}
                    </td>
                    <td className="px-3 py-3 text-slate-700">
                      {p.pillow_covers_single ?? 0}
                    </td>
                    <td className="px-3 py-3 text-slate-700">
                      {p.pillow_covers_double ?? 0}
                    </td>
                    <td className="px-3 py-3 text-slate-700 whitespace-nowrap">
                      {formatCurrency(ownerAmountOf(p))}
                    </td>
                    <td className="px-3 py-3 text-slate-700 whitespace-nowrap">
                      {formatCurrency(employeePayOf(p))}
                    </td>
                    <td className="px-3 py-3 text-slate-700 whitespace-nowrap">
                      {formatCurrency(p.single_sheet_cost || 0)}
                    </td>
                    <td className="px-3 py-3 text-slate-700 whitespace-nowrap">
                      {formatCurrency(p.double_sheet_cost || 0)}
                    </td>
                    <td className="px-3 py-3 text-slate-700 whitespace-nowrap">
                      {formatCurrency(p.pillow_cost || 0)}
                    </td>
                    <td className="px-3 py-3 text-slate-700 whitespace-nowrap">
                      {formatCurrency(productCostFromProperty(p))}
                    </td>
                    <td
                      className={
                        i % 2 === 1
                          ? "sticky right-0 z-10 bg-slate-50 px-3 py-3 text-right whitespace-nowrap group-hover:bg-slate-50 shadow-[-6px_0_8px_-6px_rgba(0,0,0,0.08)]"
                          : "sticky right-0 z-10 bg-white px-3 py-3 text-right whitespace-nowrap group-hover:bg-slate-50 shadow-[-6px_0_8px_-6px_rgba(0,0,0,0.08)]"
                      }
                    >
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="gap-1 shrink-0"
                        onClick={() => openEdit(p)}
                        aria-label={`Edit ${p.name}`}
                      >
                        <Pencil className="h-4 w-4" aria-hidden />
                        Edit
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {archived.length > 0 ? (
        <section className="space-y-3 rounded-xl border bg-white p-4 shadow-sm">
          <h2 className="font-semibold text-slate-800">Archived places</h2>
          <p className="text-sm text-slate-600">
            Past/today: view only. Tomorrow+: only if already ticked before
            remove. Reports keep history.
          </p>
          <ul className="space-y-2">
            {archived.map((p) => (
              <li
                key={p.id}
                className="flex items-center justify-between gap-3 text-sm"
              >
                <span className="min-w-0 text-base text-slate-800">
                  {p.name} · {p.owner || "—"}
                  <SourceBadges place={p} />
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    unarchiveProperty(p.id);
                    sync();
                  }}
                >
                  Restore
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* Add / Edit property */}
      <Dialog
        open={formOpen}
        onOpenChange={(open) => {
          setFormOpen(open);
          if (!open) {
            setEditingId(null);
            setForm(emptyForm());
          }
        }}
      >
        <DialogContent className="max-w-2xl">
          <DialogHeader className="pb-1">
            <DialogTitle>
              {editingId ? "Edit property" : "Add property"}
            </DialogTitle>
            <DialogDescription>
              Owner, name and size are needed to save.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSave} className="space-y-4">
            {editing && isKrossbookingPlace(editing) ? (
              <p className="rounded-lg border border-kross-200 bg-kross-50 p-3 text-sm text-kross-800">
                This place comes from Krossbooking. What you change here stays:
                a sync does not touch it. New jobs start with these beds.
              </p>
            ) : null}
            <FormSection title="1 · Place">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="space-y-1.5">
                  <Label htmlFor="place-owner">Owner</Label>
                  <Select
                    value={form.owner || undefined}
                    onValueChange={(v) => setForm({ ...form, owner: v })}
                  >
                    <SelectTrigger id="place-owner">
                      <SelectValue placeholder="Select owner" />
                    </SelectTrigger>
                    <SelectContent>
                      {owners.map((o) => (
                        <SelectItem key={o.id} value={o.name}>
                          {o.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {owners.length === 0 ? (
                    <p className="text-xs text-amber-800">
                      Add an owner first (Owners button).
                    </p>
                  ) : null}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="place-name">Place name</Label>
                  <Input
                    id="place-name"
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    autoComplete="off"
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="place-size">Size</Label>
                  <Select
                    value={form.size || undefined}
                    onValueChange={(v) =>
                      setForm({ ...form, size: v as PropertySize })
                    }
                  >
                    <SelectTrigger id="place-size">
                      <SelectValue placeholder="Select size" />
                    </SelectTrigger>
                    <SelectContent>
                      {(form.size &&
                      LEGACY_PROPERTY_SIZES.includes(form.size) &&
                      !PROPERTY_SIZES.includes(form.size)
                        ? [form.size, ...PROPERTY_SIZES]
                        : PROPERTY_SIZES
                      ).map((s) => (
                        <SelectItem key={s} value={s}>
                          {s}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1.5 sm:col-span-3">
                  <Label htmlFor="place-address">Address</Label>
                  <Input
                    id="place-address"
                    value={form.address}
                    onChange={(e) =>
                      setForm({ ...form, address: e.target.value })
                    }
                    autoComplete="off"
                  />
                </div>
              </div>
            </FormSection>

            <FormSection title="2 · Beds and pillows">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <NumberField
                  {...field("single_beds")}
                  label="Single beds"
                  required
                />
                <NumberField
                  {...field("pillow_covers_single")}
                  label="Pillows per single"
                  required
                />
                <NumberField
                  {...field("double_beds")}
                  label="Double beds"
                  required
                />
                <NumberField
                  {...field("pillow_covers_double")}
                  label="Pillows per double"
                  required
                />
                <NumberField
                  {...field("extra_pillows")}
                  label="Extra pillows"
                />
              </div>
            </FormSection>

            <FormSection title="3 · Money (€)">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <NumberField
                  {...field("owner_amount")}
                  label="Owner pay"
                  money
                  required
                />
                <NumberField
                  {...field("employee_pay_amount")}
                  label="Employee pay"
                  money
                  required
                />
                <NumberField
                  {...field("product_cost")}
                  label="Extra cost"
                  money
                />
                <NumberField
                  {...field("extra_sheet_cost")}
                  label="Extra sheet cost"
                  money
                />
              </div>
            </FormSection>

            <FormSection title="4 · Sheet and pillow rates (€)">
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                <NumberField
                  {...field("single_sheet_cost")}
                  label="Per single bed"
                  money
                />
                <NumberField
                  {...field("double_sheet_cost")}
                  label="Per double bed"
                  money
                />
                <NumberField
                  {...field("pillow_cost")}
                  label="Per extra pillow"
                  money
                />
              </div>
            </FormSection>

            {/* Italian cost preview */}
            <section className="space-y-1.5 rounded-lg border border-teal-200 bg-teal-50/60 p-3 text-sm">
              <p className="text-sm font-semibold text-teal-800">
                Calcolo costi
              </p>
              {(() => {
                const single = parseInt(form.single_beds, 10) || 0;
                const dbl = parseInt(form.double_beds, 10) || 0;
                const extraPillows = parseInt(form.extra_pillows, 10) || 0;
                const singleRate = parseFloat(form.single_sheet_cost) || 0;
                const doubleRate = parseFloat(form.double_sheet_cost) || 0;
                const pillowRate = parseFloat(form.pillow_cost) || 0;
                const extraSheet = parseFloat(form.extra_sheet_cost) || 0;
                const extraCost = parseFloat(form.product_cost) || 0;
                const singleTotal = single * singleRate;
                const doubleTotal = dbl * doubleRate;
                const pillowTotal = extraPillows * pillowRate;
                const linen = singleTotal + doubleTotal + pillowTotal;
                return (
                  <>
                    <div className="flex justify-between text-slate-700">
                      <span>
                        Letti singoli ({single} × {formatCurrency(singleRate)})
                      </span>
                      <span>{formatCurrency(singleTotal)}</span>
                    </div>
                    <div className="flex justify-between text-slate-700">
                      <span>
                        Letti doppi ({dbl} × {formatCurrency(doubleRate)})
                      </span>
                      <span>{formatCurrency(doubleTotal)}</span>
                    </div>
                    <div className="flex justify-between text-slate-700">
                      <span>
                        Cuscini extra ({extraPillows} ×{" "}
                        {formatCurrency(pillowRate)})
                      </span>
                      <span>{formatCurrency(pillowTotal)}</span>
                    </div>
                    {extraSheet > 0 ? (
                      <div className="flex justify-between text-slate-700">
                        <span>Costo lenzuola extra</span>
                        <span>{formatCurrency(extraSheet)}</span>
                      </div>
                    ) : null}
                    {extraCost > 0 ? (
                      <div className="flex justify-between text-slate-700">
                        <span>Costo extra</span>
                        <span>{formatCurrency(extraCost)}</span>
                      </div>
                    ) : null}
                    <div className="flex justify-between font-semibold text-slate-900 border-t border-teal-200 pt-1.5 mt-1">
                      <span>Totale biancheria + extra</span>
                      <span>
                        {formatCurrency(linen + extraSheet + extraCost)}
                      </span>
                    </div>
                    <p className="text-xs text-slate-700 pt-0.5">
                      Proprietario:{" "}
                      {formatCurrency(parseFloat(form.owner_amount) || 0)} ·
                      Dipendente:{" "}
                      {formatCurrency(
                        parseFloat(form.employee_pay_amount) || 0
                      )}
                    </p>
                  </>
                );
              })()}
            </section>

            <div className="flex justify-end gap-2 pt-0.5">
              <Button
                type="button"
                variant="outline"
                onClick={() => setFormOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={!form.owner.trim() || !form.size}>
                {editingId ? "Save changes" : "Add property"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Owners manager */}
      <Dialog open={ownersOpen} onOpenChange={setOwnersOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader className="shrink-0">
            <DialogTitle>Owners</DialogTitle>
            <DialogDescription>
              Add owners with WhatsApp number for the property dropdown.
            </DialogDescription>
          </DialogHeader>
          <div className="min-h-0 flex-1 flex flex-col gap-3 overflow-hidden">
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2 shrink-0">
              <Input
                aria-label="New owner name"
                value={newOwnerName}
                onChange={(e) => setNewOwnerName(e.target.value)}
                placeholder="Owner name"
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleAddOwner();
                  }
                }}
              />
              <Input
                aria-label="New owner WhatsApp number"
                value={newOwnerWhatsapp}
                onChange={(e) => setNewOwnerWhatsapp(e.target.value)}
                placeholder="WhatsApp number"
                inputMode="tel"
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleAddOwner();
                  }
                }}
              />
              <Button
                type="button"
                onClick={handleAddOwner}
                className="gap-1 shrink-0"
              >
                <Plus className="h-4 w-4" />
                Add
              </Button>
            </div>
            {owners.length === 0 ? (
              <p className="text-sm text-slate-600">No owners yet.</p>
            ) : (
              <ul className="min-h-0 flex-1 overflow-y-auto overscroll-contain divide-y rounded-lg border">
                {owners.map((o) => (
                  <li
                    key={o.id}
                    className="flex flex-col sm:flex-row sm:items-center gap-2 px-3 py-2.5 text-sm"
                  >
                    <span className="font-medium text-slate-800 sm:w-36 shrink-0">
                      {o.name}
                    </span>
                    <Input
                      aria-label={`WhatsApp number for ${o.name}`}
                      className="flex-1"
                      value={ownerWhatsappValue(o)}
                      onChange={(e) =>
                        setOwnerWhatsappDrafts((prev) => ({
                          ...prev,
                          [o.id]: e.target.value,
                        }))
                      }
                      onBlur={() => saveOwnerWhatsapp(o.id)}
                      placeholder="WhatsApp number"
                      inputMode="tel"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label={`Remove owner ${o.name}`}
                      className="shrink-0 self-end text-red-700 sm:self-auto"
                      onClick={() => handleRemoveOwner(o.id)}
                    >
                      <Trash2 className="h-4 w-4" aria-hidden />
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            <p className="shrink-0 text-xs text-slate-600">
              Use international format if possible (e.g. 393331234567). Removing
              an owner only hides them from the dropdown — places stay.
            </p>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={removeOpen} onOpenChange={setRemoveOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Archive place</DialogTitle>
            <DialogDescription>
              Soft-archive only — not permanently deleted. Past/today stay
              visible (view only). Tomorrow+ only if already assigned. You can
              restore below. History stays in reports.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <Select value={removeId || undefined} onValueChange={setRemoveId}>
              <SelectTrigger aria-label="Place to archive">
                <SelectValue placeholder="Select property" />
              </SelectTrigger>
              <SelectContent>
                {items.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name} — {p.owner}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setRemoveOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={handleRemove}
                disabled={!removeId}
              >
                Archive
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
