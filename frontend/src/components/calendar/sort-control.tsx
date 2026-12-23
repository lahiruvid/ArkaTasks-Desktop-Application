import { toPlaceSort, SORT_OPTIONS, type PlaceSort } from "@/lib/schedule-sort";

/** "Sort by [Place name]", in the heading of the owner's own places. */
export function SortControl({
  value,
  onChange,
}: {
  value: PlaceSort;
  onChange: (sort: PlaceSort) => void;
}) {
  return (
    <label className="flex items-center gap-2 font-medium">
      Sort by
      <select
        value={value}
        onChange={(e) => onChange(toPlaceSort(e.target.value))}
        className="h-9 rounded-lg border border-slate-300 bg-white px-2 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring coarse:h-11"
      >
        {SORT_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}
