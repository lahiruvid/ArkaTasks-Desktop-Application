"use client";

import { useEffect, useState } from "react";
import { Notice } from "@/components/ui/notice";
import { isDesktopApp } from "@/lib/desktop";
import { hasNoCleanings, KB_SYNC_EVENT } from "@/lib/krossbooking-sync";
import { dayText } from "@/lib/krossbooking-texts";

/** Says that a day is really empty in Krossbooking, so nobody looks for a mistake. */
export function NoCleaningsNote({ day }: { day: string }) {
  const [isEmpty, setIsEmpty] = useState(false);
  useEffect(() => {
    if (!isDesktopApp()) return;
    const read = () => setIsEmpty(hasNoCleanings(day));
    read();
    window.addEventListener(KB_SYNC_EVENT, read);
    return () => window.removeEventListener(KB_SYNC_EVENT, read);
  }, [day]);

  return isEmpty ? (
    <Notice tone="info">
      Krossbooking has no cleanings for {dayText(day)}.
    </Notice>
  ) : null;
}
