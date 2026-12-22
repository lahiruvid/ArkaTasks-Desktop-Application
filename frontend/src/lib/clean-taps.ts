import { cleanTapKey, type CleanTaps } from "@/lib/day-progress";
import { getSupabaseClient } from "@/lib/supabase";

/**
 * Places the cleaners marked as cleaned on these days. Read only: admins may
 * SELECT public.clean_outbox. Null when it cannot be read (offline, old schema).
 */
export async function loadCleanTaps(
  dates: string[]
): Promise<CleanTaps | null> {
  try {
    const supabase = await getSupabaseClient();
    if (!supabase) return null;
    const { data, error } = await supabase
      .from("clean_outbox")
      .select("apartment_id, date")
      .in("date", dates);
    if (error) return null;
    return new Set(
      (data ?? []).map((row) =>
        cleanTapKey(String(row.apartment_id), String(row.date))
      )
    );
  } catch {
    return null;
  }
}
