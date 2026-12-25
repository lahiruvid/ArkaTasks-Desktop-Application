/** Desktop app: the calls to Rust that need Supabase or the signed-in admin. */

import { invoke } from "@tauri-apps/api/core";
import { resolveCloudConfig } from "@/lib/cloud-config";
import { getAccessToken } from "@/lib/supabase";

/** The Rust side uses the same Supabase project as this web view. */
async function shareConnection() {
  const config = await resolveCloudConfig();
  if (!config) throw new Error("This app is not connected to Supabase yet.");
  await invoke("connection_set_supabase", {
    url: config.supabaseUrl,
    key: config.supabaseAnonKey,
  });
}

/** "I am alive", with the admin's current token. Rust never stores it. */
export async function sendHeartbeat(): Promise<void> {
  await shareConnection();
  const accessToken = await getAccessToken();
  if (!accessToken) throw new Error("Sign in again.");
  await invoke("heartbeat", { accessToken });
}

/** Opens the page of the Google sign-in in the normal browser. */
export async function openSignInPage(url: string): Promise<void> {
  await shareConnection();
  await invoke("open_sign_in", { url });
}
