/** Which section of Settings is open. Another page can ask for one, such as the sidebar. */

const SECTION_KEY = "arkatasks_settings_section";
export const OPEN_SECTION_EVENT = "arkatasks-open-settings-section";

export function readLastSection(): string | null {
  try {
    return localStorage.getItem(SECTION_KEY);
  } catch {
    return null;
  }
}

/** Remembers the section, and shows it when Settings is open already. */
export function openSettingsSection(id: string) {
  try {
    localStorage.setItem(SECTION_KEY, id);
  } catch {
    // Settings opens on its first section then.
  }
  window.dispatchEvent(new CustomEvent(OPEN_SECTION_EVENT, { detail: id }));
}
