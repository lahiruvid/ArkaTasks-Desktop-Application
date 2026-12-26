"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Archive, Plus, Trash2, Users } from "lucide-react";
import { PageHeader } from "@/components/layout/page-header";
import { ArchivedList } from "@/components/ui/archived-list";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { SearchPicker } from "@/components/ui/search-picker";
import { Badge } from "@/components/ui/badge";
import { DuplicatePlaces } from "@/components/properties/duplicate-places";
import {
  PlaceDialog,
  type PlaceTarget,
} from "@/components/properties/place-dialog";
import { PlacesList } from "@/components/properties/places-list";
import {
  findDuplicatePlaces,
  type DuplicateGroup,
} from "@/lib/duplicate-places";
import { isKrossbookingPlace } from "@/lib/job-day";
import { hotelBook } from "@/lib/krossbooking-hotels";
import {
  emptyPlaceForm,
  formToPlace,
  placeToForm,
  type PlaceForm,
} from "@/lib/place-form";
import { createId } from "@/lib/records";
import {
  addOwner,
  addProperty,
  archiveProperty,
  getActiveProperties,
  getOwners,
  readStoreSnapshot,
  removeOwner,
  SYNC_EVENT,
  unarchiveProperty,
  updateOwnerWhatsapp,
  updateProperty,
} from "@/lib/store";
import { useKrossbooking } from "@/lib/use-krossbooking";
import { useIsOnline } from "@/lib/use-connection";
import type { KrossbookingHotels, Owner, Property } from "@/types/database";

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

export function PropertiesClient() {
  const isOnline = useIsOnline();
  const [items, setItems] = useState<Property[]>([]);
  const [owners, setOwners] = useState<Owner[]>([]);
  const [target, setTarget] = useState<PlaceTarget | null>(null);
  const [removeOpen, setRemoveOpen] = useState(false);
  const [removeId, setRemoveId] = useState("");
  const [ownersOpen, setOwnersOpen] = useState(false);
  const [newOwnerName, setNewOwnerName] = useState("");
  const [newOwnerWhatsapp, setNewOwnerWhatsapp] = useState("");
  const [archived, setArchived] = useState<Property[]>([]);
  const accounts = useKrossbooking()?.accounts;
  const [hotelNames, setHotelNames] = useState<KrossbookingHotels>();
  const hotels = useMemo(
    () => hotelBook(hotelNames, accounts),
    [hotelNames, accounts]
  );
  const [duplicates, setDuplicates] = useState<DuplicateGroup[]>([]);

  const sync = useCallback(() => {
    setItems(getActiveProperties());
    setOwners(getOwners());
    const data = readStoreSnapshot();
    // A merged copy lives on in the place it went into: nothing to restore.
    setArchived(data.properties.filter((p) => p.archived && !p.merged_into));
    setDuplicates(findDuplicatePlaces(data));
    setHotelNames(data.krossbooking_hotels);
  }, []);

  useEffect(() => {
    sync();
    window.addEventListener(SYNC_EVENT, sync);
    return () => window.removeEventListener(SYNC_EVENT, sync);
  }, [sync]);

  const savePlace = (typed: Partial<PlaceForm>) => {
    if (target === "new") {
      const form = { ...emptyPlaceForm(), ...typed };
      addProperty(formToPlace(form, createId("p")));
    } else if (target) {
      const saved = readStoreSnapshot().properties.find(
        (p) => p.id === target.id
      );
      if (saved) {
        const form = { ...placeToForm(saved), ...typed };
        updateProperty(saved.id, formToPlace(form, saved.id, saved));
      }
    }
    setTarget(null);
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
            <Button
              onlineOnly
              onClick={() => setTarget("new")}
              className="gap-2"
            >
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
              onlineOnly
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
        <PlacesList places={items} hotels={hotels} onEdit={setTarget} />
      )}

      <ArchivedList
        kind="place"
        items={archived.map((p) => ({
          id: p.id,
          name: p.name,
          detail: (
            <>
              {p.owner}
              <SourceBadges place={p} />
            </>
          ),
          searchText: `${p.name} ${p.owner} ${p.address ?? ""}`,
        }))}
        onRestore={(id) => {
          unarchiveProperty(id);
          sync();
        }}
      />

      <PlaceDialog
        target={target}
        owners={owners}
        onSave={savePlace}
        onClose={() => setTarget(null)}
      />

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
                disabled={!isOnline}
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
                disabled={!isOnline}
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
                onlineOnly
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
                      disabled={!isOnline}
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
                      onlineOnly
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
              It leaves the Schedule and the dashboard. Past jobs and reports
              stay. Days that already have a cleaner stay too. You can restore
              it below.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <SearchPicker
              label="Place to archive"
              placeholder="Choose a place"
              value={removeId}
              onChange={setRemoveId}
              items={items.map((p) => ({
                id: p.id,
                name: p.name,
                detail: p.owner,
              }))}
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setRemoveOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                onlineOnly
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
