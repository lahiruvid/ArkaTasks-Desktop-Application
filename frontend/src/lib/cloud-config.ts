/** Which Supabase project this app uses: its address and its public (anon) key. */

export type CloudConfig = {
  supabaseUrl: string;
  supabaseAnonKey: string;
};

const SETTINGS_KEY = "dclean_cloud_config";
const DISABLED_KEY = "dclean_cloud_disabled";

let configPromise: Promise<CloudConfig | null> | null = null;

/** Accept pasted URLs that wrongly include /rest/v1 or trailing paths */
export function normalizeSupabaseUrl(raw: string): string {
  return raw
    .trim()
    .replace(/[\u200b\u200c\u200d\ufeff]/g, "") // zero-width / BOM from mobile paste
    .replace(/\s+/g, "")
    .replace(/\/+$/, "")
    .replace(/\/rest\/v1.*$/i, "")
    .replace(/\/auth\/v1.*$/i, "")
    .replace(/\/+$/, "");
}

/** JWT keys often pick up newlines/spaces when pasted on phones */
function normalizeAnonKey(raw: string): string {
  return raw
    .trim()
    .replace(/[\u200b\u200c\u200d\ufeff]/g, "")
    .replace(/\s+/g, "");
}

const normalizeConfig = (raw: Partial<CloudConfig> | null): CloudConfig => ({
  supabaseUrl: normalizeSupabaseUrl(raw?.supabaseUrl ?? ""),
  supabaseAnonKey: normalizeAnonKey(raw?.supabaseAnonKey ?? ""),
});

/** Null: these are not the address and the key of a project. */
function usableConfig(raw: Partial<CloudConfig> | null): CloudConfig | null {
  const config = normalizeConfig(raw);
  const { supabaseUrl: url, supabaseAnonKey: key } = config;
  const isExample = [url, key].some((part) => part.includes("your_supabase"));
  return !isExample && url.startsWith("http") && key.length > 20
    ? config
    : null;
}

export function loadSavedCloudConfig(): CloudConfig | null {
  if (typeof window === "undefined") return null;
  try {
    const saved = localStorage.getItem(SETTINGS_KEY);
    return saved
      ? usableConfig(JSON.parse(saved) as Partial<CloudConfig>)
      : null;
  } catch {
    return null;
  }
}

export function saveCloudConfig(config: CloudConfig | null) {
  if (typeof window === "undefined") return;
  configPromise = null;
  if (!config) {
    localStorage.removeItem(SETTINGS_KEY);
    return;
  }
  // Explicit connect clears Disconnect opt-out
  localStorage.removeItem(DISABLED_KEY);
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(normalizeConfig(config)));
}

/** User tapped Disconnect — stop falling back to env/file config on this device. */
export function setCloudDisabled(disabled: boolean) {
  if (typeof window === "undefined") return;
  configPromise = null;
  if (disabled) localStorage.setItem(DISABLED_KEY, "1");
  else localStorage.removeItem(DISABLED_KEY);
}

function isCloudDisabled(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return localStorage.getItem(DISABLED_KEY) === "1";
  } catch {
    return false;
  }
}

async function loadFileConfig(): Promise<CloudConfig | null> {
  if (typeof window === "undefined") return null;
  try {
    const res = await fetch("/dclean-config.json", { cache: "no-store" });
    if (!res.ok) return null;
    return usableConfig((await res.json()) as Partial<CloudConfig>);
  } catch {
    return null;
  }
}

const loadEnvConfig = (): CloudConfig | null =>
  usableConfig({
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
    supabaseAnonKey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  });

/** Settings on this device → /dclean-config.json → build env (unless disconnected) */
export async function resolveCloudConfig(): Promise<CloudConfig | null> {
  if (!configPromise) {
    configPromise = (async () => {
      if (isCloudDisabled()) return null;
      return (
        loadSavedCloudConfig() ?? (await loadFileConfig()) ?? loadEnvConfig()
      );
    })();
  }
  return configPromise;
}

export const isCloudConfigured = async (): Promise<boolean> =>
  (await resolveCloudConfig()) !== null;
