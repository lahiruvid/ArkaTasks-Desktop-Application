import { ClipboardList, GripVertical } from "lucide-react";
import {
  KrossbookingRowLines,
  UnreadMark,
} from "@/components/calendar/krossbooking-parts";
import { isRemovedFrom, type BedProblem } from "@/lib/job-day";
import { cn } from "@/lib/utils";
import type { Job, Property } from "@/types/database";

/** The first column of the Schedule: number, handle, name, small details and the button. */
export function PlaceCell({
  place,
  number,
  job,
  day,
  isListed,
  bedProblem,
  isHighlighted,
  handleProps,
  onOpenDetails,
}: {
  place: Property;
  number: number;
  /** The job of this day, also a cleared one */
  job: Job | undefined;
  day: string;
  /** Krossbooking wants it cleaned on this day. */
  isListed: boolean;
  bedProblem: BedProblem | null;
  /** The details have a note. */
  isHighlighted: boolean;
  /** Missing: the owner cannot move this row. */
  handleProps?: React.HTMLAttributes<HTMLButtonElement>;
  onOpenDetails: () => void;
}) {
  const isLocked = !!place.archived;
  const note = job?.notes?.trim() ?? "";
  const details = isListed ? job?.krossbooking : undefined;
  return (
    <div className="flex min-w-0 items-start gap-1">
      <span className="hidden w-4 shrink-0 pt-0.5 text-center text-[11px] leading-4 tabular-nums text-slate-600 md:block">
        {number}
        {handleProps ? (
          <button
            type="button"
            aria-label={`Move ${place.name}`}
            title="Drag to move this place, or use the arrow keys"
            className="-ml-1 -mb-1 flex h-5 w-6 cursor-grab touch-none items-center justify-center rounded text-slate-500 hover:bg-slate-200 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            {...handleProps}
          >
            <GripVertical className="h-4 w-4" aria-hidden />
          </button>
        ) : null}
      </span>
      <div className="min-w-0 flex-1 leading-tight">
        <div className="flex items-start gap-0.5">
          <div className="min-w-0 flex-1">
            <p
              title={place.name}
              className={cn(
                "truncate text-sm font-medium",
                details && "leading-4",
                isLocked ? "text-slate-600" : "text-slate-900"
              )}
            >
              {details?.unread ? <UnreadMark unread={details.unread} /> : null}
              {place.name}
              {isLocked ? (
                <span className="ml-1 text-xs font-normal text-slate-600">
                  (removed)
                </span>
              ) : null}
            </p>
            {job && details ? (
              <KrossbookingRowLines
                job={job}
                details={details}
                day={day}
                problem={bedProblem}
                isRemoved={isRemovedFrom(job, day)}
              />
            ) : (
              <p className="truncate text-xs text-slate-600">
                {place.owner || "—"}
              </p>
            )}
          </div>
          <button
            type="button"
            title={isLocked ? "Removed place — view only" : "Day details"}
            aria-label={`Details · ${place.name}`}
            disabled={isLocked}
            onClick={onOpenDetails}
            className={cn(
              "flex h-11 w-9 shrink-0 items-center justify-center rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring md:h-9",
              isLocked
                ? "cursor-not-allowed text-slate-400"
                : note || isHighlighted
                  ? "bg-teal-50 text-teal-800 hover:bg-teal-100"
                  : "text-slate-600 hover:bg-slate-100 hover:text-teal-800"
            )}
          >
            <ClipboardList className="h-4 w-4" aria-hidden />
          </button>
        </div>
        {note && !isListed ? (
          <p
            className={cn(
              "truncate text-xs",
              isLocked ? "text-slate-600" : "text-teal-800"
            )}
          >
            {note}
          </p>
        ) : null}
      </div>
    </div>
  );
}
