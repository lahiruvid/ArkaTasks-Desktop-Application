"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, UserPlus } from "lucide-react";
import { CleanerAvatar } from "@/components/dashboard/cleaner-avatar";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { SearchBox } from "@/components/ui/search-box";
import { filterByText, SEARCH_FROM } from "@/lib/search";
import { useIsOnline } from "@/lib/use-connection";
import type { Employee } from "@/types/database";

/** "Assign" button of a place without a cleaner, with the list of cleaners. */
export function AssignPopover({
  placeName,
  employees,
  placesByEmployee,
  onAssign,
}: {
  placeName: string;
  employees: Employee[];
  /** How many places each cleaner already has that day. */
  placesByEmployee: ReadonlyMap<string, number>;
  onAssign: (employeeIds: string[]) => void;
}) {
  const isOnline = useIsOnline();
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [text, setText] = useState("");

  const toggle = (id: string) =>
    setChosen((ids) =>
      ids.includes(id) ? ids.filter((i) => i !== id) : [...ids, id]
    );
  const only = employees.find((e) => e.id === chosen[0]);

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setChosen([]);
        setText("");
      }}
    >
      <PopoverTrigger
        aria-label={`Assign a cleaner to ${placeName}`}
        disabled={!isOnline}
        className="flex h-9 w-full items-center justify-center gap-2 rounded-lg border border-amber-500 bg-white text-sm font-semibold text-amber-950 transition-colors hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-900 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:border-slate-200 disabled:bg-slate-50 disabled:text-slate-400 coarse:h-11"
      >
        <UserPlus className="h-4 w-4" aria-hidden />
        Assign
      </PopoverTrigger>
      <PopoverContent aria-label={`Who cleans ${placeName}?`} align="start">
        <p className="mb-2 px-1 text-base font-bold">Who cleans {placeName}?</p>
        {employees.length === 0 ? (
          <p className="px-1 pb-1 text-sm text-slate-700">
            No cleaners yet. Add them in{" "}
            <Link href="/employees" className="font-semibold underline">
              Employees
            </Link>
            .
          </p>
        ) : (
          <>
            {employees.length >= SEARCH_FROM ? (
              <SearchBox
                label="Search a cleaner"
                value={text}
                onChange={setText}
                className="mb-2"
              />
            ) : null}
            <ul className="scroll-list max-h-[min(16rem,calc(var(--radix-popover-content-available-height)-11.5rem))]">
              {filterByText(employees, text, (e) => e.name).map((e) => {
                const places = placesByEmployee.get(e.id) ?? 0;
                const checked = chosen.includes(e.id);
                return (
                  <li key={e.id}>
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={checked}
                      aria-label={e.name}
                      onClick={() => toggle(e.id)}
                      className="flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2 text-left text-sm font-medium hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring aria-checked:bg-teal-50"
                    >
                      <span
                        aria-hidden
                        className={
                          checked
                            ? "flex h-5 w-5 shrink-0 items-center justify-center rounded-md bg-primary text-white"
                            : "h-5 w-5 shrink-0 rounded-md border-2 border-slate-400"
                        }
                      >
                        {checked ? <Check className="h-3.5 w-3.5" /> : null}
                      </span>
                      <CleanerAvatar name={e.name} color={e.color_code} />
                      <span className="min-w-0 flex-1 truncate">{e.name}</span>
                      <span className="shrink-0 text-xs text-slate-600">
                        {places} {places === 1 ? "place" : "places"}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <Button
              type="button"
              className="mt-2 w-full"
              onlineOnly
              disabled={chosen.length === 0}
              onClick={() => {
                setOpen(false);
                onAssign(chosen);
              }}
            >
              {chosen.length === 0
                ? "Choose a cleaner"
                : chosen.length === 1
                  ? `Assign ${only?.name.split(" ")[0]}`
                  : `Assign ${chosen.length} cleaners`}
            </Button>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}
