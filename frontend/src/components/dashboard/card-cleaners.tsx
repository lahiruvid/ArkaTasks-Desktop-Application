import { CleanerAvatar } from "@/components/dashboard/cleaner-avatar";
import type { PlaceCleaner } from "@/lib/day-overview";
import { firstName } from "@/lib/short-name";

const MOST_NAMES = 4;

/** Who cleans the place. Never higher than one avatar, whatever the number of cleaners. */
export function CardCleaners({ cleaners }: { cleaners: PlaceCleaner[] }) {
  if (cleaners.length === 0) return null;
  const names = cleaners.map((c) => c.name).join(", ");
  if (cleaners.length === 1)
    return (
      <p title={names} className="flex min-w-0 items-center gap-2">
        <CleanerAvatar
          name={cleaners[0].name}
          color={cleaners[0].color}
          className="ring-2 ring-white"
        />
        <span className="line-clamp-2 min-w-0 break-words text-[13px] font-medium leading-[14px] text-slate-900">
          {names}
        </span>
      </p>
    );
  const shown = cleaners.slice(0, MOST_NAMES);
  return (
    <p
      title={names}
      className="flex h-7 flex-wrap content-center items-center gap-x-1.5 overflow-hidden text-[11px] font-medium leading-[14px] text-slate-900"
    >
      {shown.map((cleaner, index) => (
        <span
          key={cleaner.id}
          className="flex min-w-0 items-center gap-1 whitespace-nowrap"
        >
          <span
            aria-hidden
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: cleaner.color }}
          />
          <span className="min-w-0 truncate">
            {firstName(cleaner.name)}
            {index < shown.length - 1 ? "," : ""}
          </span>
        </span>
      ))}
      {cleaners.length > MOST_NAMES ? (
        <span className="font-bold">+{cleaners.length - MOST_NAMES}</span>
      ) : null}
    </p>
  );
}
