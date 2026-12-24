import { useEffect, useRef } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { MOST_NUMBERS } from "@/lib/company-numbers";
import { toWhatsAppPhone } from "@/lib/whatsapp";
import type { CompanyNumber } from "@/types/database";

export const isNumberWrong = ({ phone }: CompanyNumber): boolean =>
  phone.trim() !== "" && !toWhatsAppPhone(phone);

/** A name without a number. A row with neither is no mistake: it is not saved. */
export const isNumberMissing = ({ name, phone }: CompanyNumber): boolean =>
  name.trim() !== "" && phone.trim() === "";

/** More numbers of the company, each with a name. */
export function CompanyNumbersField({
  numbers,
  askForMissing,
  onChange,
}: {
  numbers: CompanyNumber[];
  /** The owner wanted to save: now a name without a number is a mistake too. */
  askForMissing: boolean;
  onChange: (next: CompanyNumber[]) => void;
}) {
  const list = useRef<HTMLUListElement>(null);
  const isAdding = useRef(false);
  // The owner goes on typing in the row that he has just added.
  useEffect(() => {
    if (!isAdding.current) return;
    isAdding.current = false;
    list.current?.querySelector<HTMLElement>("li:last-child input")?.focus();
  }, [numbers.length]);

  const change = (index: number, patch: Partial<CompanyNumber>) =>
    onChange(numbers.map((n, i) => (i === index ? { ...n, ...patch } : n)));
  const add = () => {
    isAdding.current = true;
    onChange([...numbers, { name: "", phone: "" }]);
  };

  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-medium text-slate-900">
        More numbers for the list of the day
      </legend>
      <p className="text-sm text-slate-600">
        You send the list of all places to your number and to these: on the
        dashboard, WhatsApp cleaners, One list for the company.
      </p>
      <ul ref={list} className="space-y-3">
        {numbers.map((number, i) => {
          const error = isNumberWrong(number)
            ? "Enter the whole number with the country code, for example 393331234567."
            : askForMissing && isNumberMissing(number)
              ? "Enter the number too, or remove this row."
              : null;
          const errorId = `company-number-${i}-error`;
          return (
            <li key={i}>
              <div className="flex items-start gap-2">
                <div className="grid min-w-0 flex-1 gap-2 sm:grid-cols-[2fr_3fr]">
                  <Input
                    aria-label={`Name ${i + 1}`}
                    value={number.name}
                    onChange={(e) => change(i, { name: e.target.value })}
                    placeholder="Office"
                    maxLength={40}
                    autoComplete="off"
                  />
                  <Input
                    aria-label={`WhatsApp number ${i + 1}`}
                    value={number.phone}
                    onChange={(e) => change(i, { phone: e.target.value })}
                    placeholder="393331234567"
                    inputMode="tel"
                    maxLength={30}
                    autoComplete="off"
                    aria-invalid={!!error}
                    aria-describedby={error ? errorId : undefined}
                  />
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="shrink-0 text-slate-700"
                  aria-label={`Remove ${number.name.trim() || `number ${i + 1}`}`}
                  onClick={() => onChange(numbers.filter((_, n) => n !== i))}
                >
                  <Trash2 className="h-4 w-4" aria-hidden />
                </Button>
              </div>
              {error ? (
                <p
                  id={errorId}
                  role="alert"
                  className="mt-1.5 text-sm text-red-700"
                >
                  {error}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
      {numbers.length < MOST_NUMBERS ? (
        <Button type="button" variant="outline" className="gap-2" onClick={add}>
          <Plus className="h-4 w-4" aria-hidden />
          Add number
        </Button>
      ) : null}
    </fieldset>
  );
}
