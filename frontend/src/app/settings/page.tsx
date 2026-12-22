import { SettingsClient } from "@/components/settings/settings-client";

// Settings are admin-only: AuthGate shows the owner app only to admins on the allowlist.
export default function SettingsPage() {
  return <SettingsClient />;
}
