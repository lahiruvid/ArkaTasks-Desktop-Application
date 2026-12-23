"use client";

import { useState } from "react";
import {
  SettingsField,
  SettingsPart,
} from "@/components/settings/settings-section";
import { Input } from "@/components/ui/input";
import { SaveButton, type SaveState } from "@/components/ui/save-button";
import {
  errorText,
  saveKrossbookingSettings,
  type KrossbookingOptions,
  type KrossbookingSettings,
} from "@/lib/desktop";

const optionNames = ["arr", "dep", "per", "emp"] as const;

const addressOf = (hotelId: string) =>
  hotelId ? `https://${hotelId}.krossbooking.com` : "";

/** The Krossbooking address and the tick boxes of its cleaning page. */
export function KrossbookingOptionsForm({
  saved,
  onSaved,
}: {
  saved: KrossbookingSettings;
  onSaved: (settings: KrossbookingSettings) => void;
}) {
  const [address, setAddress] = useState(addressOf(saved.hotel_id));
  const [options, setOptions] = useState<KrossbookingOptions>(saved.options);
  const [state, setState] = useState<SaveState>({ kind: "idle" });

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setState({ kind: "saving" });
    try {
      const next = await saveKrossbookingSettings(address, options);
      setAddress(addressOf(next.hotel_id));
      onSaved(next);
      setState({ kind: "saved" });
    } catch (error) {
      setState({ kind: "error", message: errorText(error) });
    }
  };

  return (
    <SettingsPart title="Krossbooking address and list">
      <form
        onSubmit={(e) => void save(e)}
        className="max-w-xl space-y-4"
        noValidate
      >
        <SettingsField
          id="krossbooking-address"
          label="Krossbooking address"
          help="The address you open in the browser to use Krossbooking."
        >
          <Input
            id="krossbooking-address"
            value={address}
            onChange={(e) => {
              setState({ kind: "idle" });
              setAddress(e.target.value);
            }}
            placeholder="https://your-name.krossbooking.com"
            aria-describedby="krossbooking-address-help"
            autoComplete="off"
          />
        </SettingsField>
        <fieldset className="space-y-1">
          <legend className="text-sm font-medium text-slate-900">
            Tick boxes of the cleaning page
          </legend>
          <p id="krossbooking-options-help" className="text-sm text-slate-600">
            The names Krossbooking uses in its download. Change them only when
            the list misses places.
          </p>
          <div className="flex flex-wrap gap-x-6">
            {optionNames.map((name) => (
              <label
                key={name}
                className="flex min-h-11 items-center gap-2 text-sm font-medium text-slate-800"
              >
                <input
                  type="checkbox"
                  className="h-5 w-5 accent-teal-700"
                  aria-describedby="krossbooking-options-help"
                  checked={options[name]}
                  onChange={(e) => {
                    setState({ kind: "idle" });
                    setOptions({ ...options, [name]: e.target.checked });
                  }}
                />
                {name}
              </label>
            ))}
          </div>
        </fieldset>
        <SaveButton state={state} disabled={!address.trim()}>
          Save Krossbooking settings
        </SaveButton>
      </form>
    </SettingsPart>
  );
}
