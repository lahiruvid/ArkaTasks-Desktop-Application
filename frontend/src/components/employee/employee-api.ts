import type { EmployeeApartment, EmployeeHome } from "@/lib/auth";
import { getAccessToken } from "@/lib/supabase";

// Spring Boot backend behind Nginx, for example https://api.example.com.
// Set NEXT_PUBLIC_API_BASE_URL in the Cloudflare Pages build settings.
const apiBase = (process.env.NEXT_PUBLIC_API_BASE_URL ?? "")
  .trim()
  .replace(/\/+$/, "");

type ApiError = { error?: string; message?: string };

async function errorText(
  response: Response,
  fallback: string
): Promise<string> {
  const body = (await response.json().catch(() => null)) as ApiError | null;
  return body?.error || body?.message || fallback;
}

function requireApiBase(): string {
  if (!apiBase) {
    throw new Error(
      "The cleaning server is not configured for this app (NEXT_PUBLIC_API_BASE_URL)."
    );
  }
  return apiBase;
}

function apartments(value: unknown): EmployeeApartment[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((row) => row as Partial<EmployeeApartment>)
    .filter((row) => row.apartmentId && row.name)
    .map((row) => ({
      apartmentId: String(row.apartmentId),
      name: String(row.name),
    }));
}

/**
 * Employee start screen. The backend verifies the Google sign-in JWT, checks the
 * allowlist and returns today's and tomorrow's apartments.
 */
export async function requestEmployeeHome(
  accessToken: string
): Promise<EmployeeHome> {
  const base = requireApiBase();
  let response: Response;
  try {
    response = await fetch(`${base}/api/login`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
    });
  } catch {
    throw new Error(
      "Could not reach the cleaning server. Check your connection and try again."
    );
  }
  if (response.status === 401) {
    throw new Error(
      "Your Google sign-in was not accepted. Sign out and sign in again."
    );
  }
  if (response.status === 403) {
    throw new Error(
      await errorText(
        response,
        "This Google account is not on the employee list."
      )
    );
  }
  if (!response.ok) {
    throw new Error(
      await errorText(response, "Could not load your cleaning list.")
    );
  }
  const body = (await response.json()) as Partial<EmployeeHome>;
  return {
    employeeId: String(body.employeeId ?? ""),
    name: String(body.name ?? "").trim(),
    phone: body.phone ? String(body.phone) : null,
    notifyWhatsapp: body.notifyWhatsapp ? String(body.notifyWhatsapp) : null,
    companyName: body.companyName ? String(body.companyName) : null,
    todayDate: String(body.todayDate ?? ""),
    tomorrowDate: String(body.tomorrowDate ?? ""),
    today: apartments(body.today),
    tomorrow: apartments(body.tomorrow),
  };
}

/**
 * Records "I have cleaned this place". keepalive lets the request finish while
 * the phone switches to WhatsApp.
 */
export async function requestMarkClean(
  apartmentId: string,
  date: string
): Promise<void> {
  const base = requireApiBase();
  const token = await getAccessToken().catch(() => null);
  if (!token) {
    throw new Error("Sign out and sign in again to mark apartments clean.");
  }
  let response: Response;
  try {
    response = await fetch(`${base}/api/cleans`, {
      method: "POST",
      keepalive: true,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ apartmentId, date }),
    });
  } catch {
    throw new Error(
      "Could not mark this apartment clean. Check your connection."
    );
  }
  if (response.status === 401) {
    throw new Error("Your sign-in expired. Sign out and sign in again.");
  }
  if (!response.ok) {
    throw new Error(
      await errorText(response, "Could not mark this apartment clean.")
    );
  }
}
