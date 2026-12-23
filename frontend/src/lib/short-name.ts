/** Cleaner names where there is little space. The full name always shows on hover. */

/** "MARIA ROSSI" -> "Maria", "Anna Moretti" -> "Anna" */
export function firstName(name: string): string {
  const [first = ""] = name.trim().split(/\s+/);
  const isCapitals = first.length > 1 && first === first.toUpperCase();
  return isCapitals ? first[0] + first.slice(1).toLowerCase() : first;
}

const LEAST_LETTERS = 4;

/** The name, or as many letters of it as fit before "...", but at least four. */
export function shortenToFit(
  name: string,
  fits: (text: string) => boolean
): string {
  if (name.length <= LEAST_LETTERS || fits(name)) return name;
  for (let letters = name.length - 1; letters > LEAST_LETTERS; letters--) {
    const text = `${name.slice(0, letters)}...`;
    if (fits(text)) return text;
  }
  return `${name.slice(0, LEAST_LETTERS)}...`;
}
