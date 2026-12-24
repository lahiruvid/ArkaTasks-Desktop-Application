import { useEffect, useState } from "react";
import {
  getKrossbookingSettings,
  isDesktopApp,
  type KrossbookingAccount,
} from "@/lib/desktop";
import {
  isSyncing,
  KB_SYNC_EVENT,
  readStatus,
  type AccountStatus,
} from "@/lib/krossbooking-sync";
import { reportProblem } from "@/lib/report-problem";

export type AccountWithStatus = KrossbookingAccount & {
  status: AccountStatus;
  isSyncing: boolean;
};

export type KrossbookingState = {
  accounts: AccountWithStatus[];
};

/** The Krossbooking accounts and how their last sync went. Null outside the desktop app. */
export function useKrossbooking(): KrossbookingState | null {
  const [state, setState] = useState<KrossbookingState | null>(null);
  useEffect(() => {
    if (!isDesktopApp()) return;
    let active = true;
    const read = () =>
      void getKrossbookingSettings()
        .then(({ accounts }) => {
          if (!active) return;
          setState({
            accounts: accounts.map((a) => ({
              ...a,
              status: readStatus(a.id),
              isSyncing: isSyncing(a.id),
            })),
          });
        })
        // Without the accounts there is nothing to show.
        .catch((e: unknown) =>
          reportProblem("settings", "Krossbooking accounts not read", e)
        );
    read();
    window.addEventListener(KB_SYNC_EVENT, read);
    return () => {
      active = false;
      window.removeEventListener(KB_SYNC_EVENT, read);
    };
  }, []);
  return state;
}

/** Logged in before: all that a sync needs. */
export const canSync = (account: AccountWithStatus): boolean =>
  !!account.status.goodAt;

export const isFailing = (account: AccountWithStatus): boolean =>
  account.status.error !== null;
