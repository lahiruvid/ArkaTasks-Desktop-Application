/** Krossbooking logins (public.kb_accounts). Never holds or sends a password. */

import { getSupabaseClient } from "@/lib/supabase";

export type KbAccount = {
  id: string;
  label: string;
  hotel_id: string;
  username: string;
  enabled: boolean;
  last_sync_at: string | null;
  last_status: "ok" | "error" | "never";
  last_error: string | null;
};

export const DATABASE_NOT_READY =
  "The database is not ready for Krossbooking yet. Run the newest schema.sql in Supabase once.";

type PostgrestError = { code?: string; message: string };

/** Database messages written for the owner pass through; the rest get plain words. */
function explain(error: PostgrestError): Error {
  switch (error.code) {
    case "PGRST202":
    case "PGRST205":
    case "42P01":
    case "42883":
      return new Error(DATABASE_NOT_READY);
    case "42501":
    case "PGRST301":
    case "PGRST303":
      return new Error("Supabase refused this account. Sign in again.");
    case "22023":
    case "23505":
    case "P0002":
      return new Error(`${error.message.replace(/\.$/, "")}.`);
    default:
      return new Error("Could not reach Supabase. Try again.");
  }
}

async function client() {
  const supabase = await getSupabaseClient();
  if (!supabase) throw new Error("This app is not connected to Supabase yet.");
  return supabase;
}

export async function listAccounts(): Promise<KbAccount[]> {
  const { data, error } = await (
    await client()
  )
    .from("kb_accounts")
    .select(
      "id, label, hotel_id, username, enabled, last_sync_at, last_status, last_error"
    )
    .order("label");
  if (error) throw explain(error);
  return (data ?? []) as KbAccount[];
}

/** Returns the id of the new login. */
export async function addAccount(
  label: string,
  hotelId: string,
  username: string
): Promise<string> {
  const { data, error } = await (
    await client()
  ).rpc("kb_add_account", {
    p_label: label,
    p_hotel_id: hotelId,
    p_username: username,
  });
  if (error) throw explain(error);
  return String(data);
}

export async function updateAccount(
  id: string,
  label: string,
  enabled: boolean
): Promise<void> {
  const { error } = await (
    await client()
  ).rpc("kb_update_account", { p_id: id, p_label: label, p_enabled: enabled });
  if (error) throw explain(error);
}

export async function deleteAccount(id: string): Promise<void> {
  const { error } = await (
    await client()
  ).rpc("kb_delete_account", { p_id: id });
  if (error) throw explain(error);
}
