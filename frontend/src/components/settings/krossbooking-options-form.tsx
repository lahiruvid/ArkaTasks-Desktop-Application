"use client";

import { useState } from "react";
import { SettingsPart } from "@/components/settings/settings-section";
import { SaveButton, type SaveState } from "@/components/ui/save-button";
import {
  errorText,
  saveKrossbookingOptions,
  type KrossbookingOptions,
} from "@/lib/desktop";

const optionNames = ["arr", "dep", "per", "emp"] as const;

/** The tick boxes of Krossbooking's cleaning page, the same for every account. */
export function KrossbookingOptionsForm({
  saved,
}: {
  saved: KrossbookingOptions;
}) {
  const [options, setOptions] = useState<KrossbookingOptions>(saved);
  const [state, setState] = useState<SaveState>({ kind: "idle" });

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setState({ kind: "saving" });
    try {
      setOptions((await saveKrossbookingOptions(options)).options);
      setState({ kind: "saved" });
    } catch (error) {
      setState({ kind: "error", message: errorText(error) });
    }
  };

  return (
    <SettingsPart
      title="Tick boxes of the cleaning page"
      help="The names Krossbooking uses in its download, for all accounts. Change them only when the list misses places."
    >
      <form onSubmit={(e) => void save(e)} className="space-y-3" noValidate>
        <fieldset className="flex flex-wrap gap-x-6">
          <legend className="sr-only">Tick boxes of the cleaning page</legend>
          {optionNames.map((name) => (
            <label
              key={name}
              className="flex min-h-11 items-center gap-2 text-sm font-medium text-slate-800"
            >
              <input
                type="checkbox"
                className="h-5 w-5 accent-teal-700"
                checked={options[name]}
                onChange={(e) => {
                  setState({ kind: "idle" });
                  setOptions({ ...options, [name]: e.target.checked });
                }}
              />
              {name}
            </label>
          ))}
        </fieldset>
        <SaveButton state={state} variant="outline">
          Save tick boxes
        </SaveButton>
      </form>
    </SettingsPart>
  );
}
