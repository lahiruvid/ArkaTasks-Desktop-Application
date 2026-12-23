/** The whole https address of the employees' web app, or null when it is not one. */
export function toPhoneLink(text: string): string | null {
  const trimmed = text.trim();
  const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  try {
    const url = new URL(withScheme);
    const isWebsite =
      url.protocol === "https:" &&
      url.hostname.includes(".") &&
      !url.username &&
      !url.password;
    return isWebsite ? url.href.replace(/\/$/, "") : null;
  } catch {
    return null;
  }
}
