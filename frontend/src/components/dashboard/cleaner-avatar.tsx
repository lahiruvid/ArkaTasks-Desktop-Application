import { initials, textColorOn } from "@/lib/day-overview";
import { cn } from "@/lib/utils";

/** Initials on the employee's own colour. The name is always next to it as text. */
export function CleanerAvatar({
  name,
  color,
  className,
}: {
  name: string;
  color: string;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn(
        "flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[0.65rem] font-bold",
        className
      )}
      style={{ backgroundColor: color, color: textColorOn(color) }}
    >
      {initials(name)}
    </span>
  );
}
