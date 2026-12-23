"use client";

import { useState } from "react";
import { SettingsField } from "@/components/settings/settings-section";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SaveButton, type SaveState } from "@/components/ui/save-button";
import {
  errorText,
  saveKrossbookingAccount,
  type KrossbookingAccount,
} from "@/lib/desktop";

export const addressOf = (hotelId: string) =>
  `https://${hotelId}.krossbooking.com`;

/** Name, address and operator of a Krossbooking account. Never a password. */
export function KrossbookingAccountForm({
  account,
  suggestedName,
  onSaved,
  onCancel,
}: {
  /** Null: a new account. */
  account: KrossbookingAccount | null;
  suggestedName: string;
  onSaved: (accounts: KrossbookingAccount[]) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(account?.name ?? suggestedName);
  const [address, setAddress] = useState(
    account ? addressOf(account.hotel_id) : ""
  );
  const [operator, setOperator] = useState(account?.operator ?? "");
  const [state, setState] = useState<SaveState>({ kind: "idle" });

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setState({ kind: "saving" });
    try {
      const { accounts } = await saveKrossbookingAccount(account?.id ?? null, {
        name,
        address,
        operator,
      });
      onSaved(accounts);
    } catch (error) {
      setState({ kind: "error", message: errorText(error) });
    }
  };

  return (
    <form
      onSubmit={(e) => void save(e)}
      aria-label={account ? `Change ${account.name}` : "Add account"}
      className="space-y-4 rounded-lg border bg-slate-50 p-4"
      noValidate
    >
      <SettingsField
        id="krossbooking-name"
        label="Name"
        help="Your own name for it, for example the part of the city."
      >
        <Input
          id="krossbooking-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={60}
          autoComplete="off"
          aria-describedby="krossbooking-name-help"
        />
      </SettingsField>
      <SettingsField
        id="krossbooking-address"
        label="Krossbooking address"
        help="The address you open in the browser to use this account."
      >
        <Input
          id="krossbooking-address"
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          placeholder="https://your-name.krossbooking.com"
          autoComplete="off"
          aria-describedby="krossbooking-address-help"
        />
      </SettingsField>
      <SettingsField
        id="krossbooking-operator"
        label="Operator"
        help="Your name in Krossbooking's operator list. Only rooms with this operator and a departure that day become jobs."
      >
        <Input
          id="krossbooking-operator"
          value={operator}
          onChange={(e) => setOperator(e.target.value)}
          maxLength={60}
          autoComplete="off"
          aria-describedby="krossbooking-operator-help"
        />
      </SettingsField>
      <div className="flex flex-wrap items-start gap-2">
        <SaveButton
          state={state}
          disabled={!name.trim() || !address.trim() || !operator.trim()}
        >
          {account ? "Save account" : "Save and log in"}
        </SaveButton>
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
