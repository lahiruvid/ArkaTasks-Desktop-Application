import { cn } from "@/lib/utils";

/** Thin "x of y done" bar. The label is read out; show the numbers as text too. */
export function ProgressBar({
  done,
  total,
  label,
  className,
  barClassName,
}: {
  done: number;
  total: number;
  label: string;
  className?: string;
  barClassName?: string;
}) {
  const percent = total > 0 ? Math.round((done / total) * 100) : 0;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
      aria-valuetext={`${done} of ${total} done`}
      className={cn(
        "h-2 w-full overflow-hidden rounded-full bg-slate-200",
        className
      )}
    >
      <div
        className={cn(
          "h-full rounded-full bg-emerald-600 transition-[width] duration-300 motion-reduce:transition-none",
          barClassName
        )}
        style={{ width: `${percent}%` }}
      />
    </div>
  );
}
