import { NoPriceNotice } from "@/components/money/no-price";
import type { DayOverview } from "@/lib/day-overview";

/** Whole euros: these totals are for a rough idea. Exact amounts are in Reports. */
const euros = (amount: number) =>
  `${amount.toLocaleString("it-IT", { maximumFractionDigits: 0, useGrouping: "always" })} €`;

function Money({ label, amount }: { label: string; amount: number }) {
  return (
    <div className="min-w-0">
      <dt className="text-[0.8rem] font-medium 2xl:text-sm">{label}</dt>
      <dd className="whitespace-nowrap text-2xl font-bold tracking-tight tabular-nums 2xl:text-3xl">
        {euros(amount)}
      </dd>
    </div>
  );
}

function Figure({
  label,
  value,
  detail,
}: {
  label: string;
  value: number;
  detail: string;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-[0.8rem] font-medium text-slate-700 2xl:text-sm">
        {label}
      </dt>
      <dd className="text-2xl font-bold leading-tight tracking-tight tabular-nums text-slate-900 2xl:text-3xl">
        {value}
      </dd>
      <dd className="text-xs text-slate-700">{detail}</dd>
    </div>
  );
}

const RADIUS = 38;
const LENGTH = 2 * Math.PI * RADIUS;

function CleanedRing({ cleaned, total }: { cleaned: number; total: number }) {
  const part = total > 0 ? cleaned / total : 0;
  return (
    <div
      role="progressbar"
      aria-label="Places cleaned"
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={cleaned}
      aria-valuetext={`${cleaned} of ${total} cleaned`}
      className="relative h-[5.5rem] w-[5.5rem] shrink-0"
    >
      <svg viewBox="0 0 92 92" className="h-full w-full -rotate-90" aria-hidden>
        <circle
          cx="46"
          cy="46"
          r={RADIUS}
          fill="none"
          strokeWidth="10"
          className="stroke-teal-900/10"
        />
        {part > 0 ? (
          <circle
            cx="46"
            cy="46"
            r={RADIUS}
            fill="none"
            strokeWidth="10"
            strokeLinecap="round"
            strokeDasharray={`${LENGTH * part} ${LENGTH}`}
            className="stroke-primary transition-[stroke-dasharray] duration-500 motion-reduce:transition-none"
          />
        ) : null}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-slate-900">
        <span className="text-xl font-bold leading-none tabular-nums">
          {Math.round(part * 100)}%
        </span>
        <span className="mt-0.5 text-xs">cleaned</span>
      </div>
    </div>
  );
}

/** The bar with the day's money and counts. */
export function DaySummary({
  day,
  when,
}: {
  day: DayOverview;
  /** "today", "tomorrow" or "on 26 Dec" */
  when: string;
}) {
  // Rounded first, so the three amounts always add up on screen.
  const earn = Math.round(day.earn);
  const pay = Math.round(day.pay);
  return (
    <section
      aria-label={`Totals ${when}`}
      className="grid gap-3 rounded-3xl bg-[linear-gradient(105deg,#b4dccb,#dfe3cf_50%,#fad6bb)] p-3 text-[#12382f] sm:p-4 xl:grid-cols-[minmax(0,5fr)_minmax(0,8fr)]"
    >
      <dl className="grid grid-cols-2 content-center items-end gap-x-3 gap-y-3 rounded-2xl border border-white/75 bg-white/40 px-4 py-3 backdrop-blur-xl sm:grid-cols-3 xl:grid-cols-[auto_auto_auto] xl:justify-between">
        <Money label={`You earn ${when}`} amount={earn} />
        <Money label="You pay cleaners" amount={pay} />
        <Money label="Left for you" amount={earn - pay} />
      </dl>
      <div className="flex flex-col gap-4 rounded-2xl bg-white/90 px-4 py-3 backdrop-blur-xl sm:flex-row sm:items-center">
        <CleanedRing cleaned={day.cleaned} total={day.assigned} />
        <dl className="grid flex-1 grid-cols-2 gap-x-3 gap-y-3 sm:grid-cols-4 xl:grid-cols-[auto_auto_auto_auto] xl:justify-between">
          <Figure
            label="Places to clean"
            value={day.assigned}
            detail={`of ${day.assigned + day.unassigned} places`}
          />
          <Figure
            label="Cleaners"
            value={day.cleaners}
            detail={`working ${when}`}
          />
          <Figure
            label="Beds"
            value={day.beds.total}
            detail={`${day.beds.single} single, ${day.beds.double} double`}
          />
          <Figure
            label="Still to clean"
            value={day.assigned - day.cleaned}
            detail={`${day.cleaned} cleaned`}
          />
        </dl>
      </div>
      <NoPriceNotice places={day.withoutPrice} className="col-span-full" />
    </section>
  );
}
