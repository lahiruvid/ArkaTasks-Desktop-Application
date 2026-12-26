import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";

/** More names than this would hide the table below. */
const MOST_NAMES = 3;

/** A total that is too low, because places have no price yet. Nothing without such a place. */
export function NoPriceNotice({
  places,
  className,
}: {
  /** The names of the places without a price */
  places: string[];
  className?: string;
}) {
  if (places.length === 0) return null;
  const more = places.length - MOST_NAMES;
  return (
    <p
      role="status"
      className={cn(
        "flex flex-wrap items-center gap-x-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 text-sm font-medium text-amber-950",
        className
      )}
    >
      <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden />
      <span>
        {places.length === 1
          ? "1 place has no price"
          : `${places.length} places have no price`}
        , so this total is too low:{" "}
        <strong>{places.slice(0, MOST_NAMES).join(", ")}</strong>
        {more > 0 ? ` and ${more} more` : ""}
      </span>
      <Link
        href="/properties"
        className="rounded font-semibold underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        Add the price
      </Link>
    </p>
  );
}

/** In a row of the report. Opens the day, because a day that is over keeps its own price. */
export function NoPriceLink({ day }: { day: string }) {
  return (
    <Link
      href={`/calendar/?date=${day}`}
      title="Set the price in the details of this day"
      className="inline-block whitespace-nowrap rounded bg-amber-200 px-2 py-0.5 text-xs font-bold text-amber-950 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      No price
    </Link>
  );
}
