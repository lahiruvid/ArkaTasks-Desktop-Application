import { NUMBER_BOX } from "@/components/ui/number-box";
import { cn } from "@/lib/utils";

/** One cell of the Schedule: how many beds of one kind a place needs on this day. */
export function BedCell({
  label,
  count,
  onChange,
  isArchived,
  isOnline,
  hasProblem,
  className,
}: {
  /** For example "Single beds · Casa Aurora" */
  label: string;
  count: number;
  onChange: (count: number) => void;
  isArchived: boolean;
  isOnline: boolean;
  /** The beds do not fit the guests. */
  hasProblem: boolean;
  className: string;
}) {
  const isViewOnly = isArchived || !isOnline;
  return (
    <td
      className={cn(
        "border-r border-slate-200 px-1 py-1 md:sticky md:z-10",
        isArchived ? "bg-slate-200" : "bg-inherit",
        className
      )}
    >
      <input
        type="number"
        {...NUMBER_BOX}
        min={0}
        inputMode="numeric"
        disabled={isViewOnly}
        aria-label={label}
        value={count}
        onChange={(e) =>
          onChange(Math.max(0, parseInt(e.target.value, 10) || 0))
        }
        className={cn(
          "h-11 w-full rounded border px-0.5 text-center text-base tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed md:h-9 md:text-sm coarse:h-11",
          isViewOnly
            ? "border-slate-300 bg-slate-200 text-slate-600"
            : hasProblem
              ? "border-[#d08a75] bg-[#fffaf7] font-bold text-alarm-800 focus:border-alarm-800"
              : "border-slate-300 bg-white focus:border-teal-600"
        )}
      />
    </td>
  );
}
