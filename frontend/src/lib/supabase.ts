/** The Supabase client, and the session of whoever is signed in on this computer. */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { resolveCloudConfig } from "@/lib/cloud-config";
import { supabaseFetch } from "@/lib/supabase-requests";

const AUTH_STORAGE_KEY = "arkatasks-auth";

let cachedClient: SupabaseClient | null = null;
let cachedConfigKey = "";

export async function getSupabaseClient(): Promise<SupabaseClient | null> {
  const config = await resolveCloudConfig();
  if (!config) return null;
  const { supabaseUrl, supabaseAnonKey } = config;
  const key = `${supabaseUrl}|${supabaseAnonKey}`;
  if (cachedClient && cachedConfigKey === key) return cachedClient;
  // One client for owners and employees. After Google sign-in every request
  // carries the user's JWT, so the admin-only RLS policies apply.
  cachedClient = createClient(supabaseUrl, supabaseAnonKey, {
    global: { fetch: supabaseFetch },
    auth: {
      storageKey: AUTH_STORAGE_KEY,
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
      flowType: "pkce",
    },
  });
  cachedConfigKey = key;
  return cachedClient;
}

/** Current Supabase access token (JWT), refreshed by supabase-js near expiry. */
export async function getAccessToken(): Promise<string | null> {
  const supabase = await getSupabaseClient();
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

/** Whose session is on this computer, also when its token is over. Null: nobody's. */
export function savedUserId(): string | null {
  try {
    const saved = localStorage.getItem(AUTH_STORAGE_KEY) ?? "null";
    const session = JSON.parse(saved) as {
      user?: { id?: unknown };
      refresh_token?: unknown;
    } | null;
    const id = session?.refresh_token ? session.user?.id : null;
    return typeof id === "string" ? id : null;
  } catch {
    return null;
  }
}

/** Takes the session off this computer without asking Supabase. */
export function forgetSession() {
  localStorage.removeItem(AUTH_STORAGE_KEY);
}
