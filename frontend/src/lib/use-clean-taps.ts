import { useEffect, useState } from "react";
import { loadCleanTaps } from "@/lib/clean-taps";
import { isOnline, onConnectionChange } from "@/lib/connection";
import type { CleanTaps } from "@/lib/day-progress";

/**
 * Cleaner taps arrive in Supabase, not in this device's data: check on open, when the app
 * comes back to the front, and once a minute while it is visible.
 */
export function useCleanTaps(dates: string[]): CleanTaps | null {
  const [taps, setTaps] = useState<CleanTaps | null>(null);
  const dateList = [...dates].sort().join(",");

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (document.visibilityState !== "visible" || !isOnline()) return;
      const next = await loadCleanTaps(dateList.split(","));
      if (!cancelled && next) setTaps(next);
    };
    void load();
    const timer = window.setInterval(() => void load(), 60_000);
    const onVisible = () => void load();
    document.addEventListener("visibilitychange", onVisible);
    const stopListening = onConnectionChange(() => void load());
    return () => {
      cancelled = true;
      stopListening();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [dateList]);

  return taps;
}
