import { CheckCircle2, ChevronDown, ChevronRight } from "lucide-react";
import {
  COLUMNS_BEFORE_CLEANERS,
  ShadedCells,
  type ColumnShade,
} from "@/components/calendar/cleaner-columns";
import type { HotelHeading } from "@/lib/schedule-sections";
import { cn } from "@/lib/utils";

const pill =
  "flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-xs font-bold";

/**
 * The table row above the places of one hotel. It stays under the names of the cleaners while
 * the owner scrolls through the places. A click closes the hotel or opens it again.
 */
export function HotelHeadingRow({
  heading: { name, hotelId, count, sameDay, withoutCleaner },
  shades,
  isFolded,
  onToggle,
}: {
  heading: HotelHeading;
  /** One for each cleaner */
  shades: ColumnShade[];
  isFolded: boolean;
  onToggle: () => void;
}) {
  const Arrow = isFolded ? ChevronRight : ChevronDown;
  return (
    <tr>
      <th
        scope="rowgroup"
        colSpan={COLUMNS_BEFORE_CLEANERS}
        className="sticky left-0 top-[38px] z-[16] border-b border-kross-200 bg-kross-100 p-0 text-left text-kross-800"
      >
        <button
          type="button"
          aria-expanded={!isFolded}
          onClick={onToggle}
          className="flex min-h-9 w-max max-w-[100cqw] flex-wrap items-center gap-x-2 gap-y-0.5 px-2 py-1 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring coarse:min-h-11"
        >
          <Arrow className="h-4 w-4 shrink-0" aria-hidden />
          <span className="font-bold">
            {name} ({count})
          </span>
          {hotelId ? (
            <span className="text-xs font-medium">{hotelId}</span>
          ) : null}
          {sameDay > 0 ? (
            <span className={cn(pill, "bg-alarm-700 text-white")}>
              {sameDay} same-day
            </span>
          ) : null}
          {withoutCleaner > 0 ? (
            <span className={cn(pill, "bg-amber-100 text-amber-950")}>
              {withoutCleaner} without cleaner
            </span>
          ) : (
            <span className={cn(pill, "bg-emerald-100 text-emerald-900")}>
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
              All have cleaners
            </span>
          )}
        </button>
      </th>
      <ShadedCells
        shades={shades}
        className="sticky top-[38px] z-[15] border-b border-kross-200 bg-kross-100 shadow-[1px_0_theme(colors.kross.100)]"
      />
    </tr>
  );
}
