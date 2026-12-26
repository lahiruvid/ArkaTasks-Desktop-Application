import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Employee, Property } from "@/types/database";

type Tick = {
  cleaner: Employee;
  place: Property;
  isAssigned: boolean;
  /** For example "26 Dec": the cleaner comes to this place on that day instead */
  plannedFor: string | null;
  /** An archived cleaner can still be taken off this day. */
  isFuture: boolean;
  isOnline: boolean;
};

/** What a tick here would do, in words */
function labelOf(tick: Tick, isViewOnly: boolean): string {
  const { isAssigned, plannedFor } = tick;
  const cleaner = tick.cleaner.name;
  const place = tick.place.name;
  if (isViewOnly)
    return `${cleaner}, ${place}: ${isAssigned ? "assigned, " : ""}view only`;
  if (isAssigned)
    return `Unassign ${tick.cleaner.archived ? "archived " : ""}${cleaner} from ${place}`;
  return plannedFor
    ? `${cleaner} cleans ${place} on ${plannedFor}. Move it to this day`
    : `Assign ${cleaner} to ${place}`;
}

function titleOf(tick: Tick, isLocked: boolean): string | undefined {
  if (tick.place.archived) return "Archived place — view only";
  if (!tick.isOnline) return "Not connected — view only";
  if (tick.cleaner.archived)
    return isLocked
      ? "Archived cleaner — view only"
      : "Archived cleaner — tap to remove from this night";
  return tick.plannedFor ? `Planned for ${tick.plannedFor}` : undefined;
}

/** A cleaner who comes has a box in his own color, an archived one a grey box. */
function lookOf(tick: Tick, isLocked: boolean): string {
  if (tick.isAssigned) {
    const color = isLocked
      ? "border-slate-500 bg-slate-500"
      : tick.cleaner.archived
        ? "border-slate-600 bg-slate-600"
        : "border-transparent";
    return cn("text-white", color, !tick.isOnline && "opacity-60");
  }
  if (isLocked || !tick.isOnline) return "border-slate-300 bg-slate-200";
  return tick.plannedFor
    ? "border-dashed border-slate-500 bg-white text-slate-600"
    : "border-slate-400 bg-white group-hover:border-teal-600";
}

/** One cell of the Schedule: a tick says that this cleaner comes to this place. */
export function TickCell({
  onToggle,
  ...tick
}: Tick & { onToggle: () => void }) {
  const { cleaner, place, isAssigned, plannedFor, isFuture, isOnline } = tick;
  const canOnlyUntick = !!cleaner.archived && isAssigned && isFuture;
  const isLocked = !!place.archived || (!!cleaner.archived && !canOnlyUntick);
  const isViewOnly = isLocked || !isOnline;
  const color = cleaner.color_code;
  return (
    <td className={cn("p-0 text-center", isLocked && "bg-slate-200/70")}>
      <button
        type="button"
        disabled={isViewOnly}
        aria-label={labelOf(tick, isViewOnly)}
        title={titleOf(tick, isLocked)}
        onClick={onToggle}
        className="group flex h-11 w-full items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-not-allowed"
      >
        <span
          aria-hidden
          className={cn(
            "flex h-7 w-7 items-center justify-center rounded border-2",
            lookOf(tick, isLocked)
          )}
          style={
            isAssigned && !isLocked && !cleaner.archived
              ? { backgroundColor: color, borderColor: color }
              : undefined
          }
        >
          {isAssigned || plannedFor ? <Check className="h-4 w-4" /> : null}
        </span>
      </button>
    </td>
  );
}
