/** The search boxes above long lists. */

/** A list with at least so many items gets a search box. */
export const SEARCH_FROM = 11;

/** Without accents and capital letters: "citta" finds "Città". */
const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();

/** The items that have every typed word somewhere in their text. */
export function filterByText<T>(
  items: T[],
  typed: string,
  textOf: (item: T) => string
): T[] {
  const words = plain(typed).split(/\s+/).filter(Boolean);
  return items.filter((item) => {
    const text = plain(textOf(item));
    return words.every((word) => text.includes(word));
  });
}
