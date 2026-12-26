import type { CostLine, PlaceCosts } from "@/lib/place-form";
import { formatCurrency } from "@/lib/utils";

/** "2 × 8,00 € =", in front of the total */
export const howText = ({ count, price }: CostLine): string =>
  `${count} × ${formatCurrency(price)} =`;

/** How the total comes together, in one line. In Italian, as in the reports. */
export function CostStrip({ costs }: { costs: PlaceCosts }) {
  const lines: [string, CostLine][] = [
    ["Letti singoli", costs.singleBeds],
    ["Letti doppi", costs.doubleBeds],
    ["Cuscini extra", costs.extraPillows],
  ];
  const parts = [
    ...lines.map(([name, line]) => ({
      name,
      how: howText(line),
      amount: line.total,
    })),
    ...(costs.fixedLinen > 0
      ? [{ name: "Biancheria fissa", how: "", amount: costs.fixedLinen }]
      : []),
    { name: "Costo extra", how: "", amount: costs.extra },
    { name: "Lenzuola extra", how: "", amount: costs.extraSheets },
  ];
  return (
    <>
      <div className="flex flex-wrap justify-between gap-x-4">
        <span className="font-bold text-teal-800">Calcolo costi</span>
        <span className="text-slate-700">
          Proprietario {formatCurrency(costs.owner)} · Dipendente{" "}
          {formatCurrency(costs.employee)}
        </span>
      </div>
      <ul className="mt-1 flex flex-wrap items-end justify-between gap-x-1.5 gap-y-1 whitespace-nowrap leading-4 tabular-nums text-slate-600">
        {parts.map(({ name, how, amount }, i) => (
          <li key={name} className="flex items-end gap-1.5">
            {i > 0 ? (
              <span aria-hidden className="font-semibold text-slate-500">
                +
              </span>
            ) : null}
            <span>
              <span className="block text-[11px]">{name}</span>
              {how}{" "}
              <span className="font-semibold text-slate-900">
                {formatCurrency(amount)}
              </span>
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}
