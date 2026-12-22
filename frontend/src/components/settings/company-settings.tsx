"use client";

import { useCallback, useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { SaveButton, type SaveState } from "@/components/ui/save-button";
import { SettingsField } from "@/components/settings/settings-section";
import {
  flushPendingLocalWrite,
  getSettings,
  saveSettings,
  SYNC_EVENT,
} from "@/lib/store";
import { toWhatsAppPhone } from "@/lib/whatsapp";

export function CompanySettings() {
  const [companyName, setCompanyName] = useState("");
  const [whatsapp, setWhatsapp] = useState("");
  const [dirty, setDirty] = useState(false);
  const [state, setState] = useState<SaveState>({ kind: "idle" });

  // A sync must not overwrite a field while the owner is typing in it.
  const sync = useCallback(() => {
    if (dirty) return;
    const s = getSettings();
    setCompanyName(s.company_name);
    setWhatsapp(s.whatsapp ?? "");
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

  const edit = (set: (value: string) => void) => (value: string) => {
    setDirty(true);
    setState({ kind: "idle" });
    set(value);
  };
  const editName = edit(setCompanyName);
  const editWhatsapp = edit(setWhatsapp);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (nameError || whatsappError) return;
    setState({ kind: "saving" });
    const saved = saveSettings({
      company_name: companyName,
      whatsapp: whatsapp.trim() || null,
    });
    flushPendingLocalWrite();
    setCompanyName(saved.company_name);
    setWhatsapp(saved.whatsapp ?? "");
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
      <SaveButton state={state} disabled={!!nameError || !!whatsappError}>
        Save company details
      </SaveButton>
    </form>
  );
}
