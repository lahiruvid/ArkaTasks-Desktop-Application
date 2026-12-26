import { Fragment, useState } from "react";
import {
  BedDouble,
  BedSingle,
  ChevronDown,
  ChevronRight,
  Pencil,
} from "lucide-react";
import { useFolded } from "@/components/calendar/use-folded";
import { Button } from "@/components/ui/button";
import { SearchBox } from "@/components/ui/search-box";
import type { HotelBook } from "@/lib/krossbooking-hotels";
import {
  findPlaces,
  hasNoBeds,
  PLACE_FILTERS,
  placeGroups,
  type PlaceFilter,
  type PlaceGroup,
} from "@/lib/place-groups";
import {
  employeePayOf,
  ownerAmountOf,
  productCostOf,
} from "@/lib/place-prices";
import { cn, formatCurrency } from "@/lib/utils";
import type { Property } from "@/types/database";

/** The columns with money, in groups. The first one of a group has a line on its left. */
const PRICES: {
  group: string;
  columns: { title: string; valueOf: (place: Property) => number }[];
}[] = [
  {
    group: "Pay per clean",
    columns: [
      { title: "Owner", valueOf: ownerAmountOf },
      { title: "Employee", valueOf: employeePayOf },
    ],
  },
  {
    group: "Price per bed, sheets and pillows",
    columns: [
      { title: "Single", valueOf: (p) => p.single_sheet_cost || 0 },
      { title: "Double", valueOf: (p) => p.double_sheet_cost || 0 },
      { title: "+ pillow", valueOf: (p) => p.pillow_cost || 0 },
    ],
  },
  { group: "Extra", columns: [{ title: "Cost", valueOf: productCostOf }] },
];

const COLUMNS =
  // Place, beds and the button
  3 + PRICES.reduce((sum, { columns }) => sum + columns.length, 0);

const LINE = "border-l border-slate-200";

const detailsOf = ({ owner, size, address }: Property): string =>
  [owner, size, address].filter(Boolean).join(" · ") || "—";

function BedCount({
  icon: Icon,
  count,
  name,
}: {
  icon: typeof BedSingle;
  count: number;
  name: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 font-semibold",
        count > 0 ? "text-slate-900" : "text-slate-600"
      )}
    >
      <Icon
        className={cn(
          "h-4 w-4",
          count > 0 ? "text-teal-700" : "text-slate-400"
        )}
        aria-hidden
      />
      {count}
      <span className="sr-only"> {name}</span>
    </span>
  );
}

function Beds({ place }: { place: Property }) {
  if (hasNoBeds(place))
    return (
      <span className="rounded-full border border-alarm-200 bg-alarm-50 px-2.5 py-0.5 text-xs font-semibold text-alarm-700">
        Beds not set
      </span>
    );
  return (
    <>
      <span className="flex gap-3">
        <BedCount icon={BedSingle} count={place.single_beds} name="single" />
        <BedCount icon={BedDouble} count={place.double_beds} name="double" />
      </span>
      <span className="block text-xs text-slate-600">
        {place.pillow_covers_single ?? 0} and {place.pillow_covers_double ?? 0}{" "}
        pillows
      </span>
    </>
  );
}

type GroupHeading = {
  group: PlaceGroup;
  isFolded: boolean;
  onToggle: () => void;
};

/** The name of a hotel above its places. A click closes the group or opens it again. */
function GroupButton({ group, isFolded, onToggle }: GroupHeading) {
  const Arrow = isFolded ? ChevronRight : ChevronDown;
  return (
    <button
      type="button"
      aria-expanded={!isFolded}
      onClick={onToggle}
      className={cn(
        "flex min-h-10 w-full flex-wrap items-center gap-x-2 gap-y-0.5 px-3 py-1.5 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring coarse:min-h-11",
        group.isHotel
          ? "bg-kross-100 text-kross-800"
          : "bg-slate-200 text-slate-900"
      )}
    >
      <Arrow className="h-4 w-4 shrink-0" aria-hidden />
      <span className="font-bold">
        {group.title} ({group.places.length})
      </span>
      {group.hotelId ? (
        <span className="text-xs font-medium">{group.hotelId}</span>
      ) : null}
      {group.withoutBeds > 0 ? (
        <span className="rounded border border-alarm-200 bg-alarm-50 px-1.5 py-0.5 text-xs font-bold text-alarm-700">
          {group.withoutBeds} without beds
        </span>
      ) : null}
    </button>
  );
}

function PlaceRow({ place, onEdit }: { place: Property; onEdit: () => void }) {
  return (
    <tr className="group border-b bg-white last:border-0 hover:bg-slate-50">
      <td className="w-full max-w-0 px-3 py-2">
        <span
          title={place.name}
          className="block truncate font-semibold text-slate-900"
        >
          {place.name}
        </span>
        <span
          title={detailsOf(place)}
          className="block truncate text-xs text-slate-600"
        >
          {detailsOf(place)}
        </span>
      </td>
      <td className={cn("whitespace-nowrap px-3 py-2", LINE)}>
        <Beds place={place} />
      </td>
      {PRICES.map(({ group, columns }) =>
        columns.map(({ title, valueOf }, i) => (
          <td
            key={`${group} ${title}`}
            className={cn(
              "whitespace-nowrap px-3 py-2 text-right tabular-nums text-slate-700",
              i === 0 && LINE,
              valueOf === ownerAmountOf && "font-semibold text-slate-900"
            )}
          >
            {formatCurrency(valueOf(place))}
          </td>
        ))
      )}
      <td className="sticky right-0 bg-inherit px-2 py-1.5">
        <Button
          type="button"
          variant="ghost"
          className="h-9 w-9 p-0 text-slate-600"
          onClick={onEdit}
          title="Edit"
          aria-label={`Edit ${place.name}`}
        >
          <Pencil className="h-4 w-4" aria-hidden />
        </Button>
      </td>
    </tr>
  );
}

/** Phone layout of one table row: the same values, no sideways scrolling. */
function PlaceCard({ place, onEdit }: { place: Property; onEdit: () => void }) {
  const euro = (value: number | undefined) => formatCurrency(value || 0);
  const details: [string, React.ReactNode][] = [
    [
      "Beds",
      hasNoBeds(place) ? (
        <Beds place={place} />
      ) : (
        `${place.single_beds} single, ${place.double_beds} double`
      ),
    ],
    [
      "Pillows per bed",
      `${place.pillow_covers_single ?? 0} single, ${place.pillow_covers_double ?? 0} double`,
    ],
    ["Owner pay", euro(ownerAmountOf(place))],
    ["Employee pay", euro(employeePayOf(place))],
    [
      "Price per bed",
      `${euro(place.single_sheet_cost)} single, ${euro(place.double_sheet_cost)} double`,
    ],
    ["Extra pillow", euro(place.pillow_cost)],
    ["Extra cost", euro(productCostOf(place))],
  ];
  return (
    <li className="rounded-xl border bg-white p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="break-words font-semibold text-slate-900">
            {place.name}
          </h2>
          <p className="break-words text-sm text-slate-600">
            {detailsOf(place)}
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="shrink-0 gap-1"
          onClick={onEdit}
          aria-label={`Edit ${place.name}`}
        >
          <Pencil className="h-4 w-4" aria-hidden />
          Edit
        </Button>
      </div>
      <dl className="mt-3 space-y-1 border-t pt-3 text-sm">
        {details.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-3">
            <dt className="text-slate-600">{label}</dt>
            <dd className="text-right font-medium text-slate-900">{value}</dd>
          </div>
        ))}
      </dl>
    </li>
  );
}

function TableHead() {
  const group =
    "whitespace-nowrap px-3 pt-2.5 text-xs font-semibold text-teal-800";
  const column =
    "whitespace-nowrap px-3 py-2 text-xs font-semibold text-slate-600";
  return (
    <thead className="bg-slate-50">
      <tr>
        <td className={group}>Place</td>
        <td className={cn(group, LINE)}>Beds</td>
        {PRICES.map(({ group: title, columns }) => (
          <th
            key={title}
            scope="colgroup"
            colSpan={columns.length}
            className={cn(group, LINE, "text-right")}
          >
            {title}
          </th>
        ))}
        <td className="sticky right-0 bg-slate-50" />
      </tr>
      <tr className="border-b">
        <th scope="col" className={cn(column, "text-left")}>
          Name, owner and size
        </th>
        <th scope="col" className={cn(column, LINE, "text-left")}>
          Single, double
        </th>
        {PRICES.map(({ group: title, columns }) =>
          columns.map((c, i) => (
            <th
              key={`${title} ${c.title}`}
              scope="col"
              className={cn(column, "text-right", i === 0 && LINE)}
            >
              {c.title}
            </th>
          ))
        )}
        <th scope="col" className="sticky right-0 bg-slate-50">
          <span className="sr-only">Edit</span>
        </th>
      </tr>
    </thead>
  );
}

/** Every active place with its beds and prices, one group for each hotel. */
export function PlacesList({
  places,
  hotels,
  onEdit,
}: {
  places: Property[];
  hotels: HotelBook;
  onEdit: (place: Property) => void;
}) {
  const [filter, setFilter] = useState<PlaceFilter>("all");
  const [text, setText] = useState("");
  const folded = useFolded("places");
  const groups = placeGroups(findPlaces(places, filter, text), hotels);
  // A closed group must not hide what the owner searches.
  const isFolded = (key: string) => !text.trim() && folded.isFolded(key);
  const headingOf = (group: PlaceGroup) => (
    <GroupButton
      group={group}
      isFolded={isFolded(group.key)}
      onToggle={() => folded.toggle(group.key)}
    />
  );
  const rowsOf = ({ key, places: rows }: PlaceGroup) =>
    isFolded(key) ? [] : rows;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <SearchBox
          label="Search place, owner or address"
          placeholder="Search place, owner or address"
          value={text}
          onChange={setText}
          className="bg-white sm:max-w-xs"
        />
        <div role="group" aria-label="Show" className="flex flex-wrap gap-2">
          {(Object.keys(PLACE_FILTERS) as PlaceFilter[]).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={filter === key}
              onClick={() => setFilter(key)}
              className="inline-flex min-h-10 items-center gap-2 rounded-lg border bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-pressed:border-teal-700 aria-pressed:bg-teal-50 aria-pressed:text-teal-900 coarse:min-h-11"
            >
              {PLACE_FILTERS[key].label}
              <span className="tabular-nums">
                {places.filter(PLACE_FILTERS[key].test).length}
              </span>
            </button>
          ))}
        </div>
      </div>
      {groups.length === 0 ? (
        <p
          role="status"
          className="rounded-xl border border-dashed bg-white p-10 text-center text-slate-600"
        >
          No place found.
        </p>
      ) : (
        <>
          <div className="space-y-3 md:hidden">
            {groups.map((group) => (
              <Fragment key={group.key}>
                <div className="overflow-hidden rounded-lg">
                  {headingOf(group)}
                </div>
                <ul className="space-y-3">
                  {rowsOf(group).map((p) => (
                    <PlaceCard key={p.id} place={p} onEdit={() => onEdit(p)} />
                  ))}
                </ul>
              </Fragment>
            ))}
          </div>
          <div className="hidden overflow-x-auto rounded-xl border bg-white shadow-sm md:block">
            <table className="w-full min-w-[900px] text-sm">
              <TableHead />
              {groups.map((group) => (
                <tbody key={group.key} className="border-b last:border-0">
                  <tr>
                    <th scope="rowgroup" colSpan={COLUMNS} className="p-0">
                      {headingOf(group)}
                    </th>
                  </tr>
                  {rowsOf(group).map((p) => (
                    <PlaceRow key={p.id} place={p} onEdit={() => onEdit(p)} />
                  ))}
                </tbody>
              ))}
            </table>
          </div>
        </>
      )}
    </div>
  );
}
