"use client";

import { useCallback, useEffect, useState } from "react";
import {
  CompanyNumbersField,
  isNumberMissing,
  isNumberWrong,
} from "@/components/settings/company-numbers-field";
import { Input } from "@/components/ui/input";
import { SaveButton, type SaveState } from "@/components/ui/save-button";
import { SettingsField } from "@/components/settings/settings-section";
import { changesOf } from "@/lib/field-times";
import {
  flushPendingLocalWrite,
  getSettings,
  readStoreSnapshot,
  saveCompanyNumbers,
  saveSettings,
  SYNC_EVENT,
} from "@/lib/store";
import { toWhatsAppPhone } from "@/lib/whatsapp";
import type { CompanyNumber } from "@/types/database";

const savedNumbers = (): CompanyNumber[] =>
  readStoreSnapshot().company_numbers?.list ?? [];

type Company = { company_name: string; whatsapp: string | null };

const savedCompany = (): Company => {
  const { company_name, whatsapp } = getSettings();
  return { company_name, whatsapp };
};

export function CompanySettings() {
  /** What the fields had before the owner typed in one of them */
  const [shown, setShown] = useState(() => ({
    company: savedCompany(),
    numbers: savedNumbers(),
  }));
  const [companyName, setCompanyName] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [numbers, setNumbers] = useState<CompanyNumber[]>([]);
  const [askForMissing, setAskForMissing] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [state, setState] = useState<SaveState>({ kind: "idle" });

  // A sync must not overwrite a field while the owner is typing in it.
  const sync = useCallback(() => {
    if (dirty) return;
    const company = savedCompany();
    setShown({ company, numbers: savedNumbers() });
    setCompanyName(company.company_name);
    setWhatsapp(company.whatsapp ?? "");
    setNumbers(savedNumbers());
  }, [dirty]);

  useEffect(() => {
    sync();
    window.addEventListener(SYNC_EVENT, sync);
    return () => window.removeEventListener(SYNC_EVENT, sync);
  }, [sync]);

  const nameError =
    dirty && !companyName.trim() ? "Enter the company name." : null;
  const whatsappError =
    dirty && whatsapp.trim() && !toWhatsAppPhone(whatsapp)
      ? "Enter the whole number with the country code, for example 393331234567."
      : null;

  const canSave =
    !nameError && !whatsappError && !(dirty && numbers.some(isNumberWrong));

  const edit =
    <T,>(set: (value: T) => void) =>
    (value: T) => {
      setDirty(true);
      setState({ kind: "idle" });
      set(value);
    };
  const editName = edit(setCompanyName);
  const editWhatsapp = edit(setWhatsapp);
  const editNumbers = edit(setNumbers);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const isMissing = numbers.some(isNumberMissing);
    setAskForMissing(isMissing);
    if (!canSave || isMissing) return;
    setState({ kind: "saving" });
    // Only what was changed here: another computer can have saved the rest in the meantime.
    const typed = {
      company_name: companyName.trim(),
      whatsapp: whatsapp.trim() || null,
    };
    saveSettings(changesOf(shown.company, typed));
    if (numbers !== shown.numbers) saveCompanyNumbers(numbers);
    flushPendingLocalWrite();
    setDirty(false);
    setState({ kind: "saved" });
  };

  return (
    <form onSubmit={handleSave} className="max-w-md space-y-4" noValidate>
      <SettingsField
        id="company-name"
        label="Company name"
        help="Shown at the top of PDF reports and in WhatsApp messages."
        error={nameError}
      >
        <Input
          id="company-name"
          value={companyName}
          onChange={(e) => editName(e.target.value)}
          placeholder="DClean"
          aria-describedby="company-name-help"
          aria-invalid={!!nameError}
          required
        />
      </SettingsField>
      <SettingsField
        id="company-whatsapp"
        label="Your WhatsApp number"
        help="With country code, no +. Cleaners' photos and your copy of each report go here."
        error={whatsappError}
      >
        <Input
          id="company-whatsapp"
          value={whatsapp}
          onChange={(e) => editWhatsapp(e.target.value)}
          placeholder="393331234567"
          inputMode="tel"
          aria-describedby="company-whatsapp-help"
          aria-invalid={!!whatsappError}
        />
      </SettingsField>
      <CompanyNumbersField
        numbers={numbers}
        askForMissing={askForMissing}
        onChange={editNumbers}
      />
      <SaveButton state={state} onlineOnly disabled={!canSave}>
        Save company details
      </SaveButton>
    </form>
  );
}
