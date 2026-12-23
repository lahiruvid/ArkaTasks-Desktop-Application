import type { ScheduleSection } from "@/lib/place-order";
import { sortOptions, toPlaceSort, type PlaceSort } from "@/lib/schedule-sort";

/** "Sort by [Place name]", in the heading of each Schedule section. */
export function SortControl({
  section,
  value,
  onChange,
}: {
  section: ScheduleSection;
  value: PlaceSort;
  onChange: (sort: PlaceSort) => void;
}) {
  return (
    <label className="flex items-center gap-2 font-medium">
      Sort by
      <select
        value={value}
        onChange={(e) => onChange(toPlaceSort(section, e.target.value))}
        className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring coarse:h-11"
      >
        {sortOptions(section).map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}
