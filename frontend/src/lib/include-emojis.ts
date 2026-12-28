/** The owner's choice "Include emojis" for the WhatsApp messages. This computer remembers it. */

const KEY = "arkatasks_include_emojis";

export function readIncludeEmojis(): boolean {
  try {
    return localStorage.getItem(KEY) === "yes";
  } catch {
    return false;
  }
}

export function saveIncludeEmojis(isOn: boolean) {
  try {
    localStorage.setItem(KEY, isOn ? "yes" : "no");
  } catch {
    // The messages follow the choice anyway, only not the next time.
  }
}
