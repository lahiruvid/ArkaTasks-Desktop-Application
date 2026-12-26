/**
 * Keeps Supabase public.access_allowlist in step with the Employees page.
 * The Gmail address is the sign-in key; the phone is for display and WhatsApp only.
 * Only admins can write the allowlist (RLS), and the owner app is admin-only.
 */

import { currentAdminEmail } from "@/lib/auth";
import { normalizeEmail } from "@/lib/records";
import { getSupabaseClient } from "@/lib/supabase";
import type { Employee } from "@/types/database";

export type AllowlistResult = { ok: boolean; message: string };

/**
 * Why an employee cannot have this Gmail, or null. With the Gmail of an admin the employee's
 * sign-in would take the admin's place, and that person could not open the app any more.
 */
export async function gmailRefusal(
  email: string | null
): Promise<string | null> {
  if (!email) return null;
  if (email === currentAdminEmail())
    return "This is your own Gmail. An employee needs a different one.";
  const supabase = await getSupabaseClient();
  const admins = await supabase
    ?.from("access_allowlist")
    .select("email")
    .eq("email", email)
    .eq("role", "admin");
  // Without an answer the owner can go on: saving never changes the row of an admin.
  return admins?.data?.length
    ? "An admin signs in with this Gmail. An employee needs a different one."
    : null;
}

/** Adds or updates the employee's allowlist row. Removes the old row when the email changed. */
export async function saveEmployeeAccess(
  employee: Pick<Employee, "id" | "name" | "phone" | "email">,
  previousEmail?: string | null
): Promise<AllowlistResult> {
  const supabase = await getSupabaseClient();
  if (!supabase)
    return {
      ok: false,
      message: "Not connected to Supabase: sign-in access was not saved.",
    };
  const email = normalizeEmail(employee.email);
  const before = normalizeEmail(previousEmail);
  const refusal = await gmailRefusal(email);
  if (refusal) return { ok: false, message: refusal };

  if (before && before !== email) {
    const { error } = await supabase
      .from("access_allowlist")
      .delete()
      .eq("email", before)
      .eq("role", "employee");
    if (error)
      return {
        ok: false,
        message: `Could not remove ${before}: ${error.message}`,
      };
  }
  if (!email) {
    // No Gmail: make sure no old row for this employee keeps working.
    const { error } = await supabase
      .from("access_allowlist")
      .delete()
      .eq("employee_id", employee.id)
      .eq("role", "employee");
    if (error) return { ok: false, message: error.message };
    return { ok: true, message: "No Gmail set: this employee cannot sign in." };
  }

  const row = {
    role: "employee",
    employee_id: employee.id,
    display_name: employee.name,
    phone: employee.phone,
  };
  // Not an upsert: it would also change the row of an admin.
  const updated = await supabase
    .from("access_allowlist")
    .update(row)
    .eq("email", email)
    .eq("role", "employee")
    .select("email");
  const isDone = !!updated.error || updated.data.length > 0;
  const { error } = isDone
    ? updated
    : await supabase.from("access_allowlist").insert({ email, ...row });
  if (error) {
    const taken = /duplicate key|unique/i.test(error.message);
    return {
      ok: false,
      message: taken
        ? `${email} is already used by another person on the access list.`
        : `Could not save sign-in access: ${error.message}`,
    };
  }
  return { ok: true, message: `${email} can now sign in with Google.` };
}

/** Archived employees lose sign-in access. Restoring them adds it back. */
export async function removeEmployeeAccess(
  employeeId: string
): Promise<AllowlistResult> {
  const supabase = await getSupabaseClient();
  if (!supabase) return { ok: false, message: "Not connected to Supabase." };
  const { error } = await supabase
    .from("access_allowlist")
    .delete()
    .eq("employee_id", employeeId)
    .eq("role", "employee");
  return error
    ? { ok: false, message: error.message }
    : { ok: true, message: "Sign-in access removed." };
}
