import { ProgressBar } from "@/components/ui/progress-bar";
import type { DayOverview } from "@/lib/day-overview";
import { cn } from "@/lib/utils";

function Figure({
  label,
  value,
  detail,
  detailClassName,
}: {
  label: string;
  value: React.ReactNode;
  detail: React.ReactNode;
  detailClassName?: string;
}) {
  return (
    <div className="min-w-0 px-3 py-1">
      <dt className="text-sm font-medium text-slate-700">{label}</dt>
      <dd className="text-3xl font-bold leading-tight tracking-tight text-slate-900 tabular-nums">
        {value}
      </dd>
      <dd className={cn("text-xs text-slate-700", detailClassName)}>
        {detail}
      </dd>
    </div>
  );
}

/** The frosted glass bar with the day's totals. */
export function DaySummary({
  day,
  title,
}: {
  day: DayOverview;
  title: string;
}) {
  const { assigned, unassigned, cleaned, beds, unassignedBeds } = day;
  const percent = assigned > 0 ? Math.round((cleaned / assigned) * 100) : 0;
  return (
    <div className="rounded-xl border border-white/60 bg-white/80 p-3 shadow-lg shadow-slate-900/10 backdrop-blur-xl">
      <dl className="grid grid-cols-2 gap-y-3 sm:grid-cols-[0.8fr_1.5fr_1.1fr_0.8fr] lg:grid-cols-2 xl:grid-cols-[0.8fr_1.5fr_1.1fr_0.8fr]">
        <Figure
          label="Places"
          value={assigned + unassigned}
          detail={unassigned === 0 && assigned > 0 ? "all covered" : "in total"}
        />
        <Figure
          label="Beds"
          value={beds.total}
          detail={
            <>
              {beds.single} single, {beds.double} double
              {unassignedBeds.total > 0 ? (
                <span className="block">
                  +{unassignedBeds.total} without a cleaner
                </span>
              ) : null}
            </>
          }
        />
        <Figure
          label="Assigned"
          value={assigned}
          detail={unassigned > 0 ? `${unassigned} unassigned` : "0 unassigned"}
          detailClassName={
            unassigned > 0
              ? "w-fit rounded bg-amber-200 px-1.5 py-0.5 font-semibold text-amber-950"
              : undefined
          }
        />
        <Figure
          label="Cleaned"
          value={cleaned}
          detail={`${assigned - cleaned} left`}
        />
      </dl>
      <div className="mt-3 flex items-center gap-3 px-3 pb-1">
        <ProgressBar
          done={cleaned}
          total={assigned}
          label={`${title}: places cleaned`}
          className="h-2.5 bg-slate-900/15"
          barClassName="bg-emerald-700"
        />
        <span className="shrink-0 text-sm font-semibold tabular-nums text-slate-900">
          {percent}%
        </span>
      </div>
    </div>
  );
}
