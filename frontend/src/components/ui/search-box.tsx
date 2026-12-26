import { Search } from "lucide-react";
import { cn } from "@/lib/utils";

/** The search box above a long list. */
export function SearchBox({
  label,
  placeholder = "Type to search",
  value,
  onChange,
  className,
}: {
  label: string;
  placeholder?: string;
  value: string;
  onChange: (text: string) => void;
  className?: string;
}) {
  return (
    <label
      className={cn(
        "flex h-11 w-full items-center gap-2 rounded-md border border-input px-3 focus-within:ring-2 focus-within:ring-ring",
        className
      )}
    >
      <Search className="h-4 w-4 shrink-0 text-slate-600" aria-hidden />
      <input
        type="search"
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full min-w-0 bg-transparent text-base outline-none placeholder:text-slate-600 md:text-sm"
      />
    </label>
  );
}
