"use client";

import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { addDays, format, isSameDay, startOfDay, subDays } from "date-fns";
import { BookmarkPlus, Check, CheckCircle2, Copy, Lock } from "lucide-react";
import {
  columnShades,
  COLUMNS_BEFORE_CLEANERS,
  ShadedCells,
} from "@/components/calendar/cleaner-columns";
import { CleanerName } from "@/components/calendar/cleaner-name";
import { HotelHeadingRow } from "@/components/calendar/hotel-heading";
import {
  KrossbookingDayRow,
  KrossbookingSyncNow,
} from "@/components/calendar/krossbooking-day";
import { KrossbookingFacts } from "@/components/calendar/krossbooking-parts";
import { PlaceCell } from "@/components/calendar/place-cell";
import { PlacesPdfButton } from "@/components/calendar/places-pdf-button";
import { SortControl } from "@/components/calendar/sort-control";
import { useFolded } from "@/components/calendar/use-folded";
import { useRowDrag } from "@/components/calendar/use-row-drag";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type {
  Employee,
  Job,
  KrossbookingHotels,
  Property,
  ScheduleOrder,
} from "@/types/database";
import { confirmAdminEmail } from "@/lib/auth";
import { cleaningDay } from "@/lib/cleaning-day";
import {
  bedProblem,
  isAssigned,
  isFromKrossbooking,
  isKrossbookingPlace,
  isPlannedForAnotherDay,
  jobsOnDay,
  isRemovedFrom,
  tapDates,
} from "@/lib/job-day";
import { hotelBook } from "@/lib/krossbooking-hotels";
import { dayText } from "@/lib/krossbooking-texts";
import { withArranged, type ScheduleSection } from "@/lib/place-order";
import { placesReport } from "@/lib/places-report";
import { arrangedPlaces, scheduleSections } from "@/lib/schedule-sections";
import {
  readPlaceSort,
  savePlaceSort,
  toPlaceSort,
  type PlaceSort,
} from "@/lib/schedule-sort";
import { useCleanTaps } from "@/lib/use-clean-taps";
import { useKrossbooking } from "@/lib/use-krossbooking";
import {
  applyDefaultScheduleToDay,
  copyScheduleFromDayToDay,
  computeJobCostsFromProperty,
  getActiveEmployees,
  getActiveProperties,
  getAllEmployees,
  getAllJobs,
  getAllProperties,
  hasDefaultSchedule,
  readStoreSnapshot,
  saveDefaultScheduleFromDay,
  saveScheduleOrder,
  SYNC_EVENT,
  updateJobBedsForPlace,
  saveJobDayDetails,
  upsertJobForPlace,
} from "@/lib/store";
import { cn, formatCurrency, parseLocalDate } from "@/lib/utils";

/** Dates strictly older than 3 days need the signed-in Google email retyped to edit. */
const OLD_SCHEDULE_UNLOCK_KEY = "dclean_old_schedule_edit_v1";

function historyEditCutoffKey(now = new Date()): string {
  return format(subDays(startOfDay(now), 3), "yyyy-MM-dd");
}

function needsPasswordForScheduleDate(dateKey: string): boolean {
  return dateKey < historyEditCutoffKey();
}

function readOldScheduleUnlocked(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return sessionStorage.getItem(OLD_SCHEDULE_UNLOCK_KEY) === "1";
  } catch {
    return false;
  }
}

function writeOldScheduleUnlocked() {
  try {
    sessionStorage.setItem(OLD_SCHEDULE_UNLOCK_KEY, "1");
  } catch {
    /* ignore */
  }
}

interface QuickAssignProps {
  jobs: Job[];
  properties: Property[];
  employees: Employee[];
}

type BedDraft = { single: number; double: number };

const NOTE_SUGGESTIONS = [
  "Keys with reception",
  "Extra towels",
  "Early checkout",
  "Late checkout",
];

export function QuickAssign(_props: QuickAssignProps) {
  const todayKeyStr = cleaningDay();
  const today = parseLocalDate(todayKeyStr);
  const tomorrow = addDays(today, 1);
  const [selectedDate, setSelectedDate] = useState(tomorrow);
  const [properties, setProperties] = useState<Property[]>([]);
  const [allProperties, setAllProperties] = useState<Property[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [allEmployees, setAllEmployees] = useState<Employee[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [bedDrafts, setBedDrafts] = useState<Record<string, BedDraft>>({});
  const [detailPropertyId, setDetailPropertyId] = useState<string | null>(null);
  const [detailSingle, setDetailSingle] = useState(0);
  const [detailDouble, setDetailDouble] = useState(0);
  const [detailPillowPerSingle, setDetailPillowPerSingle] = useState(1);
  const [detailPillowPerDouble, setDetailPillowPerDouble] = useState(2);
  const [detailExtraPillows, setDetailExtraPillows] = useState(0);
  const [detailOwnerPay, setDetailOwnerPay] = useState(0);
  const [detailEmployeePay, setDetailEmployeePay] = useState(0);
  const [detailExtraCost, setDetailExtraCost] = useState(0);
  const [detailExtraSheetCost, setDetailExtraSheetCost] = useState(0);
  const [detailSingleSheet, setDetailSingleSheet] = useState(0);
  const [detailDoubleSheet, setDetailDoubleSheet] = useState(0);
  const [detailPillowRate, setDetailPillowRate] = useState(0);
  const [detailNote, setDetailNote] = useState("");
  const [hasDefault, setHasDefault] = useState(false);
  const [sorts, setSorts] = useState<Record<ScheduleSection, PlaceSort>>({
    krossbooking: toPlaceSort("krossbooking", null),
    own: toPlaceSort("own", null),
  });
  const [order, setOrder] = useState<ScheduleOrder>();
  const [hotelNames, setHotelNames] = useState<KrossbookingHotels>();
  const accounts = useKrossbooking()?.accounts;
  const [confirm, confirmDialog] = useConfirm();
  const [historyUnlocked, setHistoryUnlocked] = useState(
    readOldScheduleUnlocked
  );
  const [historyPwOpen, setHistoryPwOpen] = useState(false);
  const [historyPassword, setHistoryPassword] = useState("");
  const [historyPwError, setHistoryPwError] = useState<string | null>(null);
  const pendingHistoryEdit = useRef<(() => void) | null>(null);
  const [applyOpen, setApplyOpen] = useState(false);
  const [applyMode, setApplyMode] = useState<"default" | "day">("default");
  const [copyFromDate, setCopyFromDate] = useState(() =>
    format(subDays(startOfDay(new Date()), 1), "yyyy-MM-dd")
  );

  const sync = useCallback(() => {
    setProperties(getActiveProperties());
    setAllProperties(getAllProperties());
    setEmployees(getActiveEmployees());
    setAllEmployees(getAllEmployees());
    setJobs(getAllJobs());
    setHasDefault(hasDefaultSchedule());
    const { schedule_order, krossbooking_hotels } = readStoreSnapshot();
    setOrder(schedule_order);
    setHotelNames(krossbooking_hotels);
  }, []);

  useEffect(() => {
    sync();
    window.addEventListener(SYNC_EVENT, sync);
    window.addEventListener("focus", sync);
    return () => {
      window.removeEventListener(SYNC_EVENT, sync);
      window.removeEventListener("focus", sync);
    };
  }, [sync]);

  const dateKey = format(selectedDate, "yyyy-MM-dd");
  const { isFolded, toggle: toggleFolded } = useFolded(dateKey);
  /** Past only (today may receive Apply / copy). */
  const isPast = dateKey < todayKeyStr;
  /** Past + today: always show removed (locked). Tomorrow+: only if already ticked. */
  const isPastOrToday = dateKey <= todayKeyStr;
  /** Older than 3 days: edits need the Google email retyped (unlocked for this tab session). */

  const withHistoryPassword = useCallback(
    (action: () => void, opts?: { unlockOnly?: boolean }) => {
      if (!needsPasswordForScheduleDate(dateKey) || historyUnlocked) {
        if (!opts?.unlockOnly) action();
        return;
      }
      // Keep latest pending action; ignore unlock-only if a real edit is queued
      if (opts?.unlockOnly && pendingHistoryEdit.current) {
        setHistoryPassword("");
        setHistoryPwError(null);
        setHistoryPwOpen(true);
        return;
      }
      pendingHistoryEdit.current = opts?.unlockOnly ? null : action;
      setHistoryPassword("");
      setHistoryPwError(null);
      setHistoryPwOpen(true);
    },
    [dateKey, historyUnlocked]
  );

  const confirmHistoryPassword = (e: FormEvent) => {
    e.preventDefault();
    setHistoryPwError(null);
    if (!confirmAdminEmail(historyPassword)) {
      setHistoryPwError("That is not the Google email you are signed in with.");
      return;
    }
    writeOldScheduleUnlocked();
    setHistoryUnlocked(true);
    setHistoryPwOpen(false);
    setHistoryPassword("");
    const pending = pendingHistoryEdit.current;
    pendingHistoryEdit.current = null;
    pending?.();
  };

  // The dashboard links to one day: /calendar?date=yyyy-MM-dd
  useEffect(() => {
    const date = new URLSearchParams(window.location.search).get("date") ?? "";
    if (/^\d{4}-\d{2}-\d{2}$/.test(date))
      setSelectedDate(startOfDay(parseLocalDate(date)));
  }, []);

  useEffect(() => {
    setBedDrafts({});
  }, [dateKey]);

  useEffect(
    () =>
      setSorts({
        krossbooking: readPlaceSort("krossbooking"),
        own: readPlaceSort("own"),
      }),
    []
  );
  const chooseSort = (section: ScheduleSection, sort: PlaceSort) => {
    setSorts((all) => ({ ...all, [section]: sort }));
    savePlaceSort(section, sort);
  };

  const taps = useCleanTaps(tapDates(jobs, [dateKey]));

  /**
   * The job of each place on this day. Includes cancelled — for beds/notes history when
   * day was cleared — and Krossbooking jobs that are planned for another day.
   */
  const jobRecordByProperty = useMemo(
    () => jobsOnDay(jobs, dateKey, taps),
    [jobs, dateKey, taps]
  );

  /** Active schedule of this day only — cancelled days look empty in the grid. */
  const jobByProperty = useMemo(() => {
    const map = new Map<string, Job>();
    for (const [id, job] of jobRecordByProperty) {
      if (job.status === "cancelled" || isPlannedForAnotherDay(job, dateKey))
        continue;
      map.set(id, job);
    }
    return map;
  }, [jobRecordByProperty, dateKey]);

  /** Employee ids assigned on this date (non-cancelled jobs). */
  const assignedEmployeeIdsOnDay = useMemo(() => {
    const onDay = new Set<string>();
    for (const job of jobByProperty.values()) {
      for (const a of job.job_assignments ?? []) {
        onDay.add(a.employee_id);
      }
    }
    return onDay;
  }, [jobByProperty]);

  /**
   * Columns for this date:
   * - Active cleaners always
   * - Archived: past/today if on any job record; tomorrow+ only if still ticked
   */
  const displayEmployees = useMemo(() => {
    const byId = new Map<string, Employee>();
    for (const e of employees) byId.set(e.id, e);

    const archivedVisible = allEmployees.filter((e) => {
      if (!e.archived) return false;
      if (isPastOrToday) {
        for (const job of jobRecordByProperty.values()) {
          if ((job.job_assignments ?? []).some((a) => a.employee_id === e.id)) {
            return true;
          }
        }
        return false;
      }
      return assignedEmployeeIdsOnDay.has(e.id);
    });
    for (const e of archivedVisible) byId.set(e.id, e);
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [
    isPastOrToday,
    employees,
    allEmployees,
    jobRecordByProperty,
    assignedEmployeeIdsOnDay,
  ]);

  /**
   * Rows for this date:
   * - Active places always, but one from Krossbooking only when a list has it
   * - Archived: past/today if any job that day; tomorrow+ only if ticked (assignees)
   */
  const displayProperties = useMemo(() => {
    const byId = new Map<string, Property>();
    for (const p of properties) {
      const job = jobRecordByProperty.get(p.id);
      if (!isKrossbookingPlace(p) || isFromKrossbooking(p, job, dateKey))
        byId.set(p.id, p);
    }

    const archivedVisible = allProperties.filter((p) => {
      if (!p.archived) return false;
      if (isPastOrToday) {
        // Prefer real schedule history (assignees), not empty cancelled stubs
        const job = jobRecordByProperty.get(p.id);
        return job?.date === dateKey && job.job_assignments.length > 0;
      }
      const job = jobByProperty.get(p.id);
      return !!job && (job.job_assignments?.length ?? 0) > 0;
    });
    for (const p of archivedVisible) byId.set(p.id, p);
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [
    isPastOrToday,
    properties,
    allProperties,
    jobRecordByProperty,
    jobByProperty,
    dateKey,
  ]);

  const bedsFor = (property: Property): BedDraft => {
    const draft = bedDrafts[property.id];
    if (draft) return draft;
    const job = jobRecordByProperty.get(property.id);
    if (job) {
      return { single: job.single_beds, double: job.double_beds };
    }
    return {
      single: property.single_beds,
      double: property.double_beds,
    };
  };

  const setBeds = (property: Property, next: BedDraft) => {
    if (property.archived) return;
    // Don't apply a half-typed bed value after password unlock — unlock first
    if (needsPasswordForScheduleDate(dateKey) && !historyUnlocked) {
      withHistoryPassword(() => {}, { unlockOnly: true });
      return;
    }
    setBedDrafts((prev) => ({ ...prev, [property.id]: next }));
    const job = jobRecordByProperty.get(property.id);
    // Without a cleaner the beds wait for the first tick, but a Krossbooking job is there.
    if (job && (isAssigned(job) || job.krossbooking)) {
      const perSingle =
        job.single_beds > 0
          ? Math.round(
              (job.pillow_covers_single || 0) / Math.max(1, job.single_beds)
            )
          : property.pillow_covers_single;
      const perDouble =
        job.double_beds > 0
          ? Math.round(
              (job.pillow_covers_double || 0) / Math.max(1, job.double_beds)
            )
          : property.pillow_covers_double;
      updateJobBedsForPlace({
        date: dateKey,
        propertyId: property.id,
        singleBeds: next.single,
        doubleBeds: next.double,
        pillowCoversPerSingle: perSingle,
        pillowCoversPerDouble: perDouble,
        jobId: job.id,
      });
      sync();
    }
  };

  /** A Krossbooking job that is planned for another day can move to this one. */
  const mayMoveHere = async (property: Property): Promise<boolean> => {
    const planned = jobRecordByProperty.get(property.id);
    if (!planned || !isPlannedForAnotherDay(planned, dateKey)) return true;
    const names = planned.job_assignments.map((a) => a.employee_name);
    return confirm({
      title: `Clean ${property.name} on ${dayText(dateKey)} instead?`,
      body: `It is planned for ${dayText(planned.date)} with ${names.join(", ")}. It moves to ${dayText(dateKey)} with the cleaner you ticked.`,
      action: `Move to ${dayText(dateKey)}`,
    });
  };

  const toggleTick = async (property: Property, employeeId: string) => {
    if (property.archived || !(await mayMoveHere(property))) return;

    withHistoryPassword(() => {
      const emp = allEmployees.find((e) => e.id === employeeId);
      // Read from store — React state can lag behind rapid ticks
      const record = jobsOnDay(getAllJobs(), dateKey, taps).get(property.id);
      const existing =
        record &&
        record.status !== "cancelled" &&
        !isPlannedForAnotherDay(record, dateKey)
          ? record
          : undefined;
      const activeIds = new Set(employees.map((e) => e.id));
      const archivedIds = new Set(
        allEmployees.filter((e) => e.archived).map((e) => e.id)
      );
      // Always preserve archived assignees when editing other ticks
      const current = new Set(
        (existing?.job_assignments ?? [])
          .map((a) => a.employee_id)
          .filter((id) => activeIds.has(id) || archivedIds.has(id))
      );
      const isAssigned = current.has(employeeId);
      // Archived cleaners: untick only on future nights; never new-assign
      if (emp?.archived) {
        if (!isAssigned || isPastOrToday) return;
      }

      if (isAssigned) current.delete(employeeId);
      else current.add(employeeId);

      const beds = bedsFor(property);
      upsertJobForPlace({
        date: dateKey,
        property,
        employeeIds: [...current],
        employees: allEmployees,
        singleBeds: beds.single,
        doubleBeds: beds.double,
        jobId: record?.id,
      });
      setBedDrafts((prev) => {
        const copy = { ...prev };
        delete copy[property.id];
        return copy;
      });
      sync();
    });
  };

  const detailProperty = useMemo(
    () =>
      detailPropertyId
        ? (displayProperties.find((p) => p.id === detailPropertyId) ??
          properties.find((p) => p.id === detailPropertyId) ??
          null)
        : null,
    [displayProperties, properties, detailPropertyId]
  );
  const detailRecord = detailPropertyId
    ? jobRecordByProperty.get(detailPropertyId)
    : undefined;

  const detailJob = detailProperty
    ? (jobByProperty.get(detailProperty.id) ?? null)
    : null;

  const detailCosts = detailProperty
    ? computeJobCostsFromProperty(detailProperty, detailSingle, detailDouble, {
        pillow_covers_single: detailPillowPerSingle,
        pillow_covers_double: detailPillowPerDouble,
        extra_pillows: detailExtraPillows,
        single_sheet_cost: detailSingleSheet,
        double_sheet_cost: detailDoubleSheet,
        extra_sheet_cost: detailExtraSheetCost,
        pillow_cost: detailPillowRate,
        other_cost: detailExtraCost,
      })
    : null;

  const openDetails = (property: Property) => {
    if (property.archived) return;
    withHistoryPassword(() => openDetailsUnlocked(property));
  };

  const openDetailsUnlocked = (property: Property) => {
    const beds = bedsFor(property);
    const job = jobRecordByProperty.get(property.id);
    setDetailPropertyId(property.id);
    setDetailSingle(beds.single);
    setDetailDouble(beds.double);
    // Per-bed rates from job bed counts (not draft) to avoid wrong ratios
    const rateSingleBeds = job?.single_beds ?? beds.single;
    const rateDoubleBeds = job?.double_beds ?? beds.double;
    setDetailPillowPerSingle(
      job && rateSingleBeds > 0
        ? Math.round(job.pillow_covers_single / rateSingleBeds)
        : Number(property.pillow_covers_single) || 0
    );
    setDetailPillowPerDouble(
      job && rateDoubleBeds > 0
        ? Math.round(job.pillow_covers_double / rateDoubleBeds)
        : Number(property.pillow_covers_double) || 0
    );
    setDetailExtraPillows(
      job?.extra_pillows ?? (Number(property.extra_pillows) || 0)
    );
    setDetailOwnerPay(
      job
        ? job.charged_amount !== undefined && job.charged_amount !== null
          ? Number(job.charged_amount)
          : Number(property.owner_amount) || Number(property.amount) || 0
        : Number(property.owner_amount) || Number(property.amount) || 0
    );
    setDetailEmployeePay(
      job && job.employee_pay_amount !== undefined
        ? Number(job.employee_pay_amount) || 0
        : Number(property.employee_pay_amount) ||
            Number(property.owner_amount) ||
            0
    );
    setDetailExtraCost(
      job
        ? Number(job.product_cost) || 0
        : Number(property.product_cost) || Number(property.other_cost) || 0
    );
    setDetailExtraSheetCost(
      job
        ? Number(job.extra_sheet_cost) || 0
        : Number(property.extra_sheet_cost) || 0
    );
    setDetailSingleSheet(
      job?.single_sheet_cost ?? (Number(property.single_sheet_cost) || 0)
    );
    setDetailDoubleSheet(
      job?.double_sheet_cost ?? (Number(property.double_sheet_cost) || 0)
    );
    setDetailPillowRate(
      job?.pillow_cost ?? (Number(property.pillow_cost) || 0)
    );
    setDetailNote(job?.notes ?? "");
  };

  const saveDetails = () => {
    if (!detailProperty) return;
    withHistoryPassword(() => {
      const beds = { single: detailSingle, double: detailDouble };
      setBedDrafts((prev) => ({ ...prev, [detailProperty.id]: beds }));

      saveJobDayDetails({
        date: dateKey,
        property: detailProperty,
        notes: detailNote,
        singleBeds: detailSingle,
        doubleBeds: detailDouble,
        pillowCoversPerSingle: detailPillowPerSingle,
        pillowCoversPerDouble: detailPillowPerDouble,
        extraPillows: detailExtraPillows,
        ownerAmount: detailOwnerPay,
        employeePayAmount: detailEmployeePay,
        extraCost: detailExtraCost,
        singleSheetCost: detailSingleSheet,
        doubleSheetCost: detailDoubleSheet,
        extraSheetCost: detailExtraSheetCost,
        pillowUnitCost: detailPillowRate,
        jobId: jobRecordByProperty.get(detailProperty.id)?.id,
      });

      setDetailPropertyId(null);
      setDetailNote("");
      sync();
    });
  };

  const recordOf = (placeId: string) => jobRecordByProperty.get(placeId);

  const sections = scheduleSections({
    places: displayProperties,
    day: dateKey,
    sorts,
    order,
    hotels: hotelBook(hotelNames, accounts),
    recordOf,
    activeJobOf: (placeId) => jobByProperty.get(placeId),
  });

  const fromKrossbooking = sections.find(({ key }) => key === "krossbooking");

  /** The owner dragged a row: what he sees now is his own order. */
  const moveRow = (groupKey: string, from: number, to: number) => {
    const section = sections.find(({ groups }) =>
      groups.some((group) => group.key === groupKey)
    );
    if (!section) return;
    const arranged = arrangedPlaces(section, groupKey, from, to);
    const saved = readStoreSnapshot().schedule_order?.[section.key]?.ids;
    saveScheduleOrder(section.key, withArranged(saved ?? [], arranged));
    chooseSort(section.key, "mine");
    sync();
  };
  const handleProps = useRowDrag(moveRow);
  const columns = COLUMNS_BEFORE_CLEANERS + displayEmployees.length;
  const shades = columnShades(displayEmployees);

  const activePlaces = displayProperties.filter((p) => !p.archived);
  const assignedCount = activePlaces.filter((p) => {
    const job = recordOf(p.id);
    return !!job && isAssigned(job);
  }).length;
  const total = activePlaces.length;
  const done = total > 0 && assignedCount === total;

  const handleSaveDefault = () => {
    if (properties.length === 0) {
      window.alert("Add places first, then save a default schedule.");
      return;
    }
    const ok = window.confirm(
      `Save this day’s schedule as the default?\n\n${assignedCount} of ${total} places have cleaners (empty places are saved too).\n\nThen use Apply default on today or any future night to fill that day from this layout (or copy from any other date).`
    );
    if (!ok) return;
    const n = saveDefaultScheduleFromDay(dateKey);
    setHasDefault(n > 0);
    window.alert(
      n > 0
        ? `Default saved (${n} places, including empties). Use Apply default to fill another night.`
        : "Nothing to save."
    );
    sync();
  };

  const openApplyDialog = () => {
    if (isPast) {
      window.alert(
        "Apply / copy fills today or a future night only — past days stay as history."
      );
      return;
    }
    if (properties.length === 0) {
      window.alert("Add places first.");
      return;
    }
    setApplyMode(hasDefault ? "default" : "day");
    setCopyFromDate(
      format(subDays(selectedDate, 1), "yyyy-MM-dd") === dateKey
        ? format(subDays(selectedDate, 2), "yyyy-MM-dd")
        : format(subDays(selectedDate, 1), "yyyy-MM-dd")
    );
    setApplyOpen(true);
  };

  const confirmApplyOrCopy = () => {
    if (isPast) return;
    const run = () => {
      let n = 0;
      if (applyMode === "default") {
        if (!hasDefault) {
          window.alert(
            "No saved default yet. Choose “Copy from a date”, or Save as default first."
          );
          return;
        }
        n = applyDefaultScheduleToDay(dateKey);
      } else {
        if (!copyFromDate || copyFromDate === dateKey) {
          window.alert("Pick a different date to copy from.");
          return;
        }
        n = copyScheduleFromDayToDay(copyFromDate, dateKey);
      }
      setBedDrafts({});
      setApplyOpen(false);
      sync();
      if (n === 0) {
        window.alert(
          applyMode === "default"
            ? "Could not apply default (no places)."
            : "Nothing copied — source day may be empty or same as target."
        );
      }
    };
    withHistoryPassword(run);
  };

  return (
    <div className="space-y-4">
      <div className="space-y-4 rounded-xl border bg-white p-4 shadow-sm">
        <section aria-labelledby="schedule-date">
          <h2
            id="schedule-date"
            className="text-sm font-semibold text-slate-900"
          >
            1. Choose the date
          </h2>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button
              variant={isSameDay(selectedDate, today) ? "default" : "outline"}
              aria-pressed={isSameDay(selectedDate, today)}
              onClick={() => setSelectedDate(today)}
            >
              Today
            </Button>
            <Button
              variant={
                isSameDay(selectedDate, tomorrow) ? "default" : "outline"
              }
              aria-pressed={isSameDay(selectedDate, tomorrow)}
              onClick={() => setSelectedDate(tomorrow)}
            >
              Tomorrow
            </Button>
            <Input
              type="date"
              aria-label="Another date"
              value={dateKey}
              onChange={(e) => {
                if (!e.target.value) return;
                setSelectedDate(startOfDay(parseLocalDate(e.target.value)));
              }}
              className="w-auto"
            />
            <span className="text-base font-semibold text-slate-900">
              {format(selectedDate, "EEEE, MMM d")}
            </span>
            {fromKrossbooking ? (
              <PlacesPdfButton
                // Another day: what happened to the last file is not about it.
                key={dateKey}
                hasPlaces={fromKrossbooking.count > 0}
                makeReport={() =>
                  placesReport(dateKey, fromKrossbooking, recordOf)
                }
              />
            ) : null}
          </div>
          {needsPasswordForScheduleDate(dateKey) ? (
            <p className="mt-2 flex items-start gap-1.5 text-sm text-amber-900">
              <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
              <span>
                This day is older than 3 days.
                {historyUnlocked
                  ? " Editing unlocked for this session."
                  : " Retype your Google email to change ticks, beds, or day details."}
              </span>
            </p>
          ) : null}
        </section>

        <section
          aria-labelledby="schedule-tick"
          className="flex flex-col gap-3 border-t pt-4 lg:flex-row lg:items-start lg:justify-between"
        >
          <div className="max-w-xl">
            <h2
              id="schedule-tick"
              className="text-sm font-semibold text-slate-900"
            >
              2. Tick who cleans each place
            </h2>
            <p className="mt-1 text-sm text-slate-600">
              Save as default keeps this layout. Apply default fills{" "}
              <span className="font-medium text-slate-900">this date</span> from
              the saved layout, or copies any other date.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              className="gap-1.5"
              onClick={handleSaveDefault}
              disabled={properties.length === 0}
            >
              <BookmarkPlus className="h-4 w-4" aria-hidden />
              Save as default
            </Button>
            <Button
              type="button"
              className="gap-1.5"
              onClick={openApplyDialog}
              disabled={properties.length === 0 || isPast}
              title={
                isPast
                  ? "Select today or a future night to fill"
                  : "Fill this day from default or any date"
              }
            >
              <Copy className="h-4 w-4" aria-hidden />
              Apply default
            </Button>
          </div>
        </section>

        <p
          role="status"
          className={cn(
            "flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold",
            done
              ? "bg-emerald-100 text-emerald-900"
              : "bg-amber-100 text-amber-950"
          )}
        >
          {done ? (
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />
          ) : null}
          {assignedCount} of {total} places have cleaners
        </p>
      </div>

      {properties.length === 0 || displayEmployees.length === 0 ? (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-5 text-base text-amber-950">
          {properties.length === 0
            ? "Add properties first (Properties page), then come back."
            : "Add employees first (Employees page), then come back."}
        </div>
      ) : null}
      <div className="rounded-xl border bg-white shadow-sm overflow-hidden">
        <div
          data-scroll-box
          className="max-h-[max(360px,calc(100vh-260px))] overflow-auto [container-type:inline-size]"
        >
          <table
            className="w-full min-w-[calc(262px+var(--cleaners)*44px)] table-fixed border-collapse text-sm md:min-w-[calc(332px+var(--cleaners)*32px)]"
            // Place + two bed columns + 32 px for each cleaner, 44 px on a phone.
            style={
              { "--cleaners": displayEmployees.length } as React.CSSProperties
            }
          >
            <thead className="sticky top-0 z-20">
              <tr className="h-[39px] bg-teal-700 text-white">
                <th
                  scope="col"
                  className="sticky left-0 z-30 w-[150px] border-r border-teal-600 bg-teal-700 px-2 py-2 text-left md:w-[220px]"
                >
                  Place
                </th>
                <th
                  scope="col"
                  className="z-30 w-14 border-r border-teal-600 bg-teal-800 px-1 py-2 text-center text-xs font-semibold leading-tight md:sticky md:left-[220px]"
                  title="Single beds this day"
                >
                  Single
                </th>
                <th
                  scope="col"
                  className="z-30 w-14 border-r border-teal-600 bg-teal-800 px-1 py-2 text-center text-xs font-semibold leading-tight md:sticky md:left-[276px]"
                  title="Double beds this day"
                >
                  Double
                </th>
                {displayEmployees.map((emp, column) => (
                  <th
                    key={emp.id}
                    scope="col"
                    className={cn(
                      "px-px py-1.5 text-center font-semibold",
                      shades[column] &&
                        "bg-[linear-gradient(theme(colors.slate.900/14%),theme(colors.slate.900/14%))]",
                      emp.archived
                        ? "bg-slate-600 text-slate-200"
                        : // No light line between two columns of uneven width.
                          "relative before:absolute before:inset-y-0 before:-right-px before:w-0.5 before:bg-teal-700 before:content-[''] last:before:hidden"
                    )}
                    title={
                      emp.archived
                        ? `${emp.name} (removed — view only)`
                        : emp.name
                    }
                  >
                    <div
                      aria-hidden
                      className={cn(
                        "mx-auto mb-0.5 h-2.5 w-2.5 rounded-full ring-1 ring-white/70",
                        emp.archived && "grayscale opacity-50"
                      )}
                      style={{ backgroundColor: emp.color_code }}
                    />
                    <CleanerName name={emp.name} />
                  </th>
                ))}
              </tr>
            </thead>
            {sections.map((section) => (
              <tbody key={section.key}>
                <tr className="border-b bg-slate-200">
                  <th
                    scope="rowgroup"
                    colSpan={COLUMNS_BEFORE_CLEANERS}
                    className="sticky left-0 bg-inherit p-0 text-left"
                  >
                    {/* Its own background: no shade runs behind the words. */}
                    <div className="flex min-h-9 w-max max-w-[100cqw] flex-wrap items-center gap-x-4 bg-slate-200 px-2 py-0.5 text-sm font-semibold text-slate-900">
                      {section.title} ({section.count})
                      <SortControl
                        section={section.key}
                        value={sorts[section.key]}
                        onChange={(sort) => chooseSort(section.key, sort)}
                      />
                      {section.key === "krossbooking" ? (
                        <KrossbookingSyncNow />
                      ) : null}
                    </div>
                  </th>
                  <ShadedCells
                    shades={shades}
                    className="bg-slate-200 shadow-[1px_0_theme(colors.slate.200)]"
                  />
                </tr>
                {section.key === "krossbooking" ? (
                  <KrossbookingDayRow
                    day={dateKey}
                    hasPlaces={section.count > 0}
                    columns={columns}
                  />
                ) : null}
                {section.groups.map((group) => {
                  const rows = isFolded(group.key) ? [] : group.rows;
                  const fixed = rows.filter((row) => !row.canMove).length;
                  return (
                    <Fragment key={group.key}>
                      {group.heading ? (
                        <HotelHeadingRow
                          heading={group.heading}
                          shades={shades}
                          isFolded={isFolded(group.key)}
                          onToggle={() => toggleFolded(group.key)}
                        />
                      ) : null}
                      {rows.map(({ place: property, canMove }, index) => {
                        const job = jobByProperty.get(property.id);
                        const jobRecord = jobRecordByProperty.get(property.id);
                        const listed = section.key === "krossbooking";
                        const problem =
                          listed && !isPast
                            ? bedProblem(jobRecord, taps)
                            : null;
                        const assignedIds = new Set(
                          (job?.job_assignments ?? []).map((a) => a.employee_id)
                        );
                        const planned =
                          jobRecord &&
                          isPlannedForAnotherDay(jobRecord, dateKey)
                            ? jobRecord
                            : null;
                        const plannedIds = new Set(
                          planned?.job_assignments.map((a) => a.employee_id)
                        );
                        const isDone = assignedIds.size > 0;
                        const beds = bedsFor(property);
                        const placeLocked = !!property.archived;

                        return (
                          <tr
                            key={property.id}
                            aria-label={`${property.name}, ${section.title}`}
                            data-group={canMove ? group.key : undefined}
                            className={cn(
                              "border-b",
                              placeLocked
                                ? "bg-slate-200 text-slate-600"
                                : cn(
                                    index % 2 === 1
                                      ? "bg-slate-50"
                                      : "bg-white",
                                    !isDone && "bg-amber-50",
                                    listed && "border-kross-200 bg-kross-50",
                                    problem && "border-alarm-300 bg-alarm-50"
                                  )
                            )}
                          >
                            <td
                              className={cn(
                                "sticky left-0 z-10 border-r border-slate-200 px-2 py-1.5",
                                placeLocked ? "bg-slate-200" : "bg-inherit",
                                problem &&
                                  "shadow-[inset_4px_0_0_theme(colors.alarm.500)]"
                              )}
                            >
                              <PlaceCell
                                place={property}
                                number={index + 1}
                                job={jobRecord}
                                day={dateKey}
                                isListed={listed}
                                bedProblem={problem}
                                isHighlighted={
                                  listed &&
                                  (!!jobRecord?.krossbooking?.notes ||
                                    !!planned)
                                }
                                handleProps={
                                  canMove
                                    ? handleProps(
                                        group.key,
                                        index - fixed,
                                        rows.length - fixed
                                      )
                                    : undefined
                                }
                                onOpenDetails={() => openDetails(property)}
                              />
                            </td>
                            <td
                              className={cn(
                                "border-r border-slate-200 px-1 py-1 md:sticky md:z-10 md:left-[220px]",
                                placeLocked ? "bg-slate-200" : "bg-inherit"
                              )}
                            >
                              <input
                                type="number"
                                min={0}
                                inputMode="numeric"
                                disabled={placeLocked}
                                aria-label={`Single beds · ${property.name}`}
                                value={beds.single}
                                onChange={(e) =>
                                  setBeds(property, {
                                    single: Math.max(
                                      0,
                                      parseInt(e.target.value, 10) || 0
                                    ),
                                    double: beds.double,
                                  })
                                }
                                className={cn(
                                  "h-11 w-full rounded border px-0.5 text-center text-base tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-ring md:h-9 md:text-sm coarse:h-11",
                                  placeLocked
                                    ? "cursor-not-allowed border-slate-300 bg-slate-200 text-slate-600"
                                    : problem
                                      ? "border-[#d08a75] bg-[#fffaf7] font-bold text-alarm-800 focus:border-alarm-800"
                                      : "border-slate-300 bg-white focus:border-teal-600"
                                )}
                              />
                            </td>
                            <td
                              className={cn(
                                "border-r border-slate-200 px-1 py-1 md:sticky md:z-10 md:left-[276px]",
                                placeLocked ? "bg-slate-200" : "bg-inherit"
                              )}
                            >
                              <input
                                type="number"
                                min={0}
                                inputMode="numeric"
                                disabled={placeLocked}
                                aria-label={`Double beds · ${property.name}`}
                                value={beds.double}
                                onChange={(e) =>
                                  setBeds(property, {
                                    single: beds.single,
                                    double: Math.max(
                                      0,
                                      parseInt(e.target.value, 10) || 0
                                    ),
                                  })
                                }
                                className={cn(
                                  "h-11 w-full rounded border px-0.5 text-center text-base tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-ring md:h-9 md:text-sm coarse:h-11",
                                  placeLocked
                                    ? "cursor-not-allowed border-slate-300 bg-slate-200 text-slate-600"
                                    : problem
                                      ? "border-[#d08a75] bg-[#fffaf7] font-bold text-alarm-800 focus:border-alarm-800"
                                      : "border-slate-300 bg-white focus:border-teal-600"
                                )}
                              />
                            </td>
                            {displayEmployees.map((emp, column) => {
                              const checked = assignedIds.has(emp.id);
                              const comesAnotherDay = plannedIds.has(emp.id);
                              // Archived: view-only on past/today; on tomorrow+ can untick if assigned
                              const canUntickArchived =
                                !!emp.archived &&
                                checked &&
                                !placeLocked &&
                                !isPastOrToday;
                              const locked =
                                placeLocked ||
                                (!!emp.archived && !canUntickArchived);
                              return (
                                <td
                                  key={emp.id}
                                  style={shades[column]}
                                  className={cn(
                                    "p-0 text-center",
                                    locked && "bg-slate-200/70"
                                  )}
                                >
                                  <button
                                    type="button"
                                    disabled={locked}
                                    aria-label={
                                      locked
                                        ? `${emp.name}, ${property.name}: ${checked ? "assigned, " : ""}view only`
                                        : canUntickArchived
                                          ? `Unassign archived ${emp.name} from ${property.name}`
                                          : checked
                                            ? `Unassign ${emp.name} from ${property.name}`
                                            : planned && comesAnotherDay
                                              ? `${emp.name} cleans ${property.name} on ${dayText(planned.date)}. Move it to this day`
                                              : `Assign ${emp.name} to ${property.name}`
                                    }
                                    title={
                                      placeLocked
                                        ? "Archived place — view only"
                                        : canUntickArchived
                                          ? "Archived cleaner — tap to remove from this night"
                                          : emp.archived
                                            ? "Archived cleaner — view only"
                                            : planned && comesAnotherDay
                                              ? `Planned for ${dayText(planned.date)}`
                                              : undefined
                                    }
                                    onClick={() =>
                                      void toggleTick(property, emp.id)
                                    }
                                    className={cn(
                                      "group flex h-11 w-full items-center justify-center",
                                      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
                                      locked && "cursor-not-allowed"
                                    )}
                                  >
                                    <span
                                      aria-hidden
                                      className={cn(
                                        "flex h-7 w-7 items-center justify-center rounded border-2",
                                        checked
                                          ? locked
                                            ? "border-slate-500 bg-slate-500 text-white"
                                            : canUntickArchived
                                              ? "border-slate-600 bg-slate-600 text-white"
                                              : "border-transparent text-white"
                                          : locked
                                            ? "border-slate-300 bg-slate-200"
                                            : comesAnotherDay
                                              ? "border-dashed border-slate-500 bg-white text-slate-600"
                                              : "border-slate-400 bg-white group-hover:border-teal-600"
                                      )}
                                      style={
                                        checked && !locked && !canUntickArchived
                                          ? {
                                              backgroundColor: emp.color_code,
                                              borderColor: emp.color_code,
                                            }
                                          : undefined
                                      }
                                    >
                                      {checked || comesAnotherDay ? (
                                        <Check className="h-4 w-4" />
                                      ) : null}
                                    </span>
                                  </button>
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </Fragment>
                  );
                })}
              </tbody>
            ))}
          </table>
        </div>
      </div>

      {confirmDialog}

      <Dialog
        open={detailPropertyId !== null}
        onOpenChange={(open) => {
          if (!open) {
            setDetailPropertyId(null);
            setDetailNote("");
          }
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Day details</DialogTitle>
            <DialogDescription>
              {detailProperty
                ? `${detailProperty.name}${
                    detailProperty.owner ? ` · ${detailProperty.owner}` : ""
                  } · ${format(selectedDate, "EEE, MMM d")}`
                : "Beds, note, and costs for this place today."}
            </DialogDescription>
          </DialogHeader>
          {detailProperty && detailCosts ? (
            <div className="space-y-4">
              {detailRecord?.krossbooking ? (
                <KrossbookingFacts
                  details={detailRecord.krossbooking}
                  isRemoved={isRemovedFrom(detailRecord, dateKey)}
                  plannedFor={
                    isPlannedForAnotherDay(detailRecord, dateKey)
                      ? dayText(detailRecord.date)
                      : ""
                  }
                />
              ) : null}
              <section className="space-y-2">
                <p className="text-sm font-semibold text-teal-800">
                  Beds and pillows
                </p>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label htmlFor="detail-single">Single beds</Label>
                    <Input
                      id="detail-single"
                      type="number"
                      min={0}
                      value={detailSingle}
                      onChange={(e) =>
                        setDetailSingle(
                          Math.max(0, parseInt(e.target.value, 10) || 0)
                        )
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="detail-double">Double beds</Label>
                    <Input
                      id="detail-double"
                      type="number"
                      min={0}
                      value={detailDouble}
                      onChange={(e) =>
                        setDetailDouble(
                          Math.max(0, parseInt(e.target.value, 10) || 0)
                        )
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="detail-pillow-s">
                      Pillow per single bed
                    </Label>
                    <Input
                      id="detail-pillow-s"
                      type="number"
                      min={0}
                      value={detailPillowPerSingle}
                      onChange={(e) =>
                        setDetailPillowPerSingle(
                          Math.max(0, parseInt(e.target.value, 10) || 0)
                        )
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="detail-pillow-d">
                      Pillow per double bed
                    </Label>
                    <Input
                      id="detail-pillow-d"
                      type="number"
                      min={0}
                      value={detailPillowPerDouble}
                      onChange={(e) =>
                        setDetailPillowPerDouble(
                          Math.max(0, parseInt(e.target.value, 10) || 0)
                        )
                      }
                    />
                  </div>
                  <div className="space-y-1 col-span-2">
                    <Label htmlFor="detail-extra-pillows">
                      Number of extra pillows
                    </Label>
                    <Input
                      id="detail-extra-pillows"
                      type="number"
                      min={0}
                      value={detailExtraPillows}
                      onChange={(e) =>
                        setDetailExtraPillows(
                          Math.max(0, parseInt(e.target.value, 10) || 0)
                        )
                      }
                    />
                  </div>
                </div>
              </section>

              <section className="space-y-2">
                <p className="text-sm font-semibold text-teal-800">Money (€)</p>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <Label htmlFor="detail-owner">Owner Pay (€)</Label>
                    <Input
                      id="detail-owner"
                      type="number"
                      step="0.01"
                      min={0}
                      value={detailOwnerPay}
                      onChange={(e) =>
                        setDetailOwnerPay(
                          Math.max(0, parseFloat(e.target.value) || 0)
                        )
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="detail-emp">Employee Pay (€)</Label>
                    <Input
                      id="detail-emp"
                      type="number"
                      step="0.01"
                      min={0}
                      value={detailEmployeePay}
                      onChange={(e) =>
                        setDetailEmployeePay(
                          Math.max(0, parseFloat(e.target.value) || 0)
                        )
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="detail-extra-cost">Extra cost (€)</Label>
                    <Input
                      id="detail-extra-cost"
                      type="number"
                      step="0.01"
                      min={0}
                      value={detailExtraCost}
                      onChange={(e) =>
                        setDetailExtraCost(
                          Math.max(0, parseFloat(e.target.value) || 0)
                        )
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="detail-extra-sheet">
                      Extra sheet cost (€)
                    </Label>
                    <Input
                      id="detail-extra-sheet"
                      type="number"
                      step="0.01"
                      min={0}
                      value={detailExtraSheetCost}
                      onChange={(e) =>
                        setDetailExtraSheetCost(
                          Math.max(0, parseFloat(e.target.value) || 0)
                        )
                      }
                    />
                  </div>
                </div>
              </section>

              <section className="space-y-2">
                <p className="text-sm font-semibold text-teal-800">
                  Price per bed (€)
                </p>
                <div className="grid grid-cols-3 gap-3">
                  <div className="space-y-1">
                    <Label htmlFor="detail-sheet-s">Price per single bed</Label>
                    <Input
                      id="detail-sheet-s"
                      type="number"
                      step="0.01"
                      min={0}
                      value={detailSingleSheet}
                      onChange={(e) =>
                        setDetailSingleSheet(
                          Math.max(0, parseFloat(e.target.value) || 0)
                        )
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="detail-sheet-d">Price per double bed</Label>
                    <Input
                      id="detail-sheet-d"
                      type="number"
                      step="0.01"
                      min={0}
                      value={detailDoubleSheet}
                      onChange={(e) =>
                        setDetailDoubleSheet(
                          Math.max(0, parseFloat(e.target.value) || 0)
                        )
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor="detail-pillow-rate">
                      Price per extra pillow
                    </Label>
                    <Input
                      id="detail-pillow-rate"
                      type="number"
                      step="0.01"
                      min={0}
                      value={detailPillowRate}
                      onChange={(e) =>
                        setDetailPillowRate(
                          Math.max(0, parseFloat(e.target.value) || 0)
                        )
                      }
                    />
                  </div>
                </div>
              </section>

              <div className="space-y-2">
                <Label htmlFor="job-note">Note for cleaners</Label>
                <textarea
                  id="job-note"
                  rows={3}
                  value={detailNote}
                  onChange={(e) => setDetailNote(e.target.value)}
                  placeholder="e.g. Keys with reception, extra towels…"
                  className="flex w-full rounded-md border border-input bg-white px-3 py-2 text-sm shadow-sm placeholder:text-slate-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
                <div className="flex flex-wrap gap-1.5">
                  {NOTE_SUGGESTIONS.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() =>
                        setDetailNote((prev) =>
                          prev.trim() ? `${prev.trim()}, ${s}` : s
                        )
                      }
                      className="min-h-11 rounded-md border border-slate-300 bg-slate-50 px-3 text-sm text-slate-800 hover:border-teal-600 hover:bg-teal-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:min-h-9 coarse:min-h-11"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-lg border bg-slate-50 p-3 space-y-1.5 text-sm">
                <p className="text-sm font-semibold text-teal-800">
                  Calcolo costi
                </p>
                <div className="flex justify-between text-slate-600">
                  <span>
                    Letti singoli ({detailSingle} ×{" "}
                    {formatCurrency(detailSingleSheet)})
                  </span>
                  <span>
                    {formatCurrency(detailSingle * detailSingleSheet)}
                  </span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>
                    Letti doppi ({detailDouble} ×{" "}
                    {formatCurrency(detailDoubleSheet)})
                  </span>
                  <span>
                    {formatCurrency(detailDouble * detailDoubleSheet)}
                  </span>
                </div>
                <div className="flex justify-between text-slate-600">
                  <span>
                    Cuscini extra ({detailExtraPillows} ×{" "}
                    {formatCurrency(detailPillowRate)})
                  </span>
                  <span>
                    {formatCurrency(detailExtraPillows * detailPillowRate)}
                  </span>
                </div>
                {detailSingleSheet === 0 &&
                detailDoubleSheet === 0 &&
                detailPillowRate === 0 &&
                detailCosts.linen_cost > 0 ? (
                  <div className="flex justify-between text-slate-600">
                    <span>Biancheria fissa (legacy)</span>
                    <span>{formatCurrency(detailCosts.linen_cost)}</span>
                  </div>
                ) : null}
                {detailCosts.extra_sheet_cost > 0 ? (
                  <div className="flex justify-between text-slate-600">
                    <span>Costo lenzuola extra</span>
                    <span>{formatCurrency(detailCosts.extra_sheet_cost)}</span>
                  </div>
                ) : null}
                {detailCosts.product_cost > 0 ? (
                  <div className="flex justify-between text-slate-600">
                    <span>Costo extra</span>
                    <span>{formatCurrency(detailCosts.product_cost)}</span>
                  </div>
                ) : null}
                <div className="flex justify-between font-semibold text-slate-800 border-t pt-1.5 mt-1">
                  <span>Totale biancheria + extra</span>
                  <span>
                    {formatCurrency(
                      detailCosts.linen_cost +
                        detailCosts.extra_sheet_cost +
                        detailCosts.product_cost
                    )}
                  </span>
                </div>
                <p className="pt-1 text-xs text-slate-700">
                  Proprietario: {formatCurrency(detailOwnerPay)} · Dipendente:{" "}
                  {formatCurrency(detailEmployeePay)}
                </p>
              </div>

              <div className="flex justify-end gap-2 pt-1">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setDetailPropertyId(null);
                    setDetailNote("");
                  }}
                >
                  Cancel
                </Button>
                <Button type="button" onClick={saveDetails}>
                  Save details
                </Button>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>

      <Dialog open={applyOpen} onOpenChange={setApplyOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Apply / copy schedule</DialogTitle>
            <DialogDescription>
              Fill{" "}
              <span className="font-medium text-slate-800">
                {format(selectedDate, "EEEE, MMM d")}
              </span>{" "}
              with the saved default, or copy ticks and beds from any other day.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm">
                <input
                  type="radio"
                  className="mt-0.5 h-5 w-5 accent-teal-700"
                  name="apply-mode"
                  checked={applyMode === "default"}
                  onChange={() => setApplyMode("default")}
                  disabled={!hasDefault}
                />
                <span>
                  <span className="font-medium text-slate-800">
                    Saved default
                  </span>
                  <span className="block text-slate-600">
                    {hasDefault
                      ? "Use the layout from Save as default"
                      : "No default saved yet — save one first, or copy from a date"}
                  </span>
                </span>
              </label>
              <label className="flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm">
                <input
                  type="radio"
                  className="mt-0.5 h-5 w-5 accent-teal-700"
                  name="apply-mode"
                  checked={applyMode === "day"}
                  onChange={() => setApplyMode("day")}
                />
                <span>
                  <span className="font-medium text-slate-800">
                    Copy from any date
                  </span>
                  <span className="block text-slate-600">
                    Copies cleaners and bed counts into this day’s fields
                  </span>
                </span>
              </label>
            </div>
            {applyMode === "day" ? (
              <div className="space-y-1.5">
                <Label htmlFor="copy-from-date">Copy from</Label>
                <input
                  id="copy-from-date"
                  type="date"
                  value={copyFromDate}
                  onChange={(e) => setCopyFromDate(e.target.value)}
                  className="flex h-11 w-full rounded-md border border-input bg-white px-3 text-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:text-sm"
                />
                {copyFromDate === dateKey ? (
                  <p className="text-xs text-amber-800">
                    Pick a different date than the one you are filling.
                  </p>
                ) : null}
              </div>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setApplyOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="button"
                className="gap-2"
                onClick={confirmApplyOrCopy}
                disabled={
                  (applyMode === "default" && !hasDefault) ||
                  (applyMode === "day" &&
                    (!copyFromDate || copyFromDate === dateKey))
                }
              >
                <Copy className="h-4 w-4" aria-hidden />
                Fill this day
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={historyPwOpen}
        onOpenChange={(open) => {
          if (!open) {
            setHistoryPwOpen(false);
            setHistoryPassword("");
            setHistoryPwError(null);
            pendingHistoryEdit.current = null;
          }
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Confirm old-day edit</DialogTitle>
            <DialogDescription>
              Schedules older than 3 days are protected. Retype the Google email
              you signed in with. After unlock, you can edit old days for this
              browser tab.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={confirmHistoryPassword} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="history-edit-pass">Your Google email</Label>
              <Input
                id="history-edit-pass"
                type="email"
                autoComplete="email"
                autoFocus
                value={historyPassword}
                onChange={(e) => setHistoryPassword(e.target.value)}
                required
              />
            </div>
            {historyPwError ? (
              <p className="text-sm text-red-600" role="alert">
                {historyPwError}
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setHistoryPwOpen(false);
                  setHistoryPassword("");
                  setHistoryPwError(null);
                  pendingHistoryEdit.current = null;
                }}
              >
                Cancel
              </Button>
              <Button type="submit" className="gap-2">
                <Lock className="h-4 w-4" aria-hidden />
                Unlock &amp; continue
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
