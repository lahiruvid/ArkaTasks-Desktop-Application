"use client";

import { useId, useRef, useState } from "react";
import { Check, ChevronDown, Search } from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { filterByText, SEARCH_FROM } from "@/lib/search";
import { cn } from "@/lib/utils";

export type PickerItem = {
  id: string;
  name: string;
  /** Next to the name, for example the owner */
  detail?: string;
};

/** A dropdown for a list that can be long: it scrolls, and typing finds an item. */
export function SearchPicker({
  id,
  label,
  placeholder,
  items,
  value,
  onChange,
}: {
  id?: string;
  label: string;
  placeholder: string;
  items: PickerItem[];
  /** Id of the chosen item, empty for none */
  value: string;
  onChange: (id: string) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [text, setText] = useState("");
  const [active, setActive] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const listId = useId();
  const found = filterByText(items, text, (i) => `${i.name} ${i.detail ?? ""}`);
  const optionId = (index: number) => `${listId}-${index}`;

  const goTo = (index: number) => {
    const next = Math.max(0, Math.min(found.length - 1, index));
    setActive(next);
    list.current?.children[next]?.scrollIntoView({ block: "nearest" });
  };
  const choose = (item: PickerItem | undefined) => {
    if (!item) return;
    onChange(item.id);
    setIsOpen(false);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const steps: Record<string, number> = {
      ArrowDown: active + 1,
      ArrowUp: active - 1,
      PageDown: active + 8,
      PageUp: active - 8,
    };
    if (e.key === "Enter") choose(found[active]);
    else if (e.key in steps) goTo(steps[e.key]);
    else return;
    e.preventDefault();
  };

  return (
    <Popover
      // The page behind a dialog does not scroll; `modal` lets this list scroll there.
      modal
      open={isOpen}
      onOpenChange={(open) => {
        setIsOpen(open);
        setText("");
        setActive(
          Math.max(
            0,
            items.findIndex((i) => i.id === value)
          )
        );
      }}
    >
      <PopoverTrigger
        id={id}
        aria-label={label}
        className="flex h-11 w-full items-center justify-between gap-2 rounded-md border border-input bg-white px-3 text-left text-base focus:outline-none focus:ring-2 focus:ring-ring md:text-sm"
      >
        <span className="min-w-0 truncate">
          {items.find((i) => i.id === value)?.name ?? placeholder}
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 opacity-50" aria-hidden />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        sideOffset={4}
        aria-label={label}
        onOpenAutoFocus={(e) => {
          // With a short list there is no search box: the list takes the keys.
          if (items.length < SEARCH_FROM) {
            e.preventDefault();
            list.current?.focus();
          }
          requestAnimationFrame(() =>
            list.current?.children[active]?.scrollIntoView({ block: "nearest" })
          );
        }}
        className="flex max-h-[min(23.5rem,var(--radix-popover-content-available-height))] w-[var(--radix-popover-trigger-width)] flex-col rounded-md p-0 shadow-md"
      >
        {items.length >= SEARCH_FROM ? (
          <div className="flex shrink-0 items-center gap-2 border-b px-3">
            <Search className="h-4 w-4 shrink-0 text-slate-600" aria-hidden />
            <input
              role="combobox"
              aria-label={`Search: ${label}`}
              aria-expanded
              aria-controls={listId}
              aria-activedescendant={found[active] && optionId(active)}
              autoComplete="off"
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setActive(0);
              }}
              onKeyDown={onKeyDown}
              placeholder="Type to search"
              className="h-11 w-full min-w-0 bg-transparent text-base outline-none placeholder:text-slate-600 md:text-sm"
            />
            <span role="status" className="shrink-0 text-xs text-slate-600">
              {found.length} of {items.length}
            </span>
          </div>
        ) : null}
        <ul
          ref={list}
          id={listId}
          role="listbox"
          aria-label={label}
          tabIndex={items.length >= SEARCH_FROM ? -1 : 0}
          aria-activedescendant={found[active] && optionId(active)}
          onKeyDown={onKeyDown}
          className="scroll-list min-h-0 flex-1 p-1 outline-none"
        >
          {found.map((item, index) => (
            <li
              key={item.id}
              id={optionId(index)}
              role="option"
              aria-selected={item.id === value}
              onClick={() => choose(item)}
              onPointerMove={() => setActive(index)}
              className={cn(
                "flex min-h-11 cursor-default items-center gap-2 rounded-sm py-1.5 pl-2 pr-2 text-sm md:min-h-9 coarse:min-h-11",
                index === active && "bg-accent/10"
              )}
            >
              <Check
                aria-hidden
                className={cn(
                  "h-4 w-4 shrink-0",
                  item.id !== value && "invisible"
                )}
              />
              <span className="min-w-0 flex-1 truncate font-medium text-slate-900">
                {item.name}
              </span>
              {item.detail ? (
                <span className="max-w-[45%] shrink-0 truncate text-xs text-slate-600">
                  {item.detail}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
        {found.length === 0 ? (
          <p className="px-3 pb-3 text-sm text-slate-700">Nothing found.</p>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}
