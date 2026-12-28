/** What jsPDF's own fonts can write besides the signs up to "ÿ". */
const MORE_SIGNS = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";

const isKnown = (sign: string) => sign <= "ÿ" || MORE_SIGNS.includes(sign);

function toKnown(sign: string): string {
  if (isKnown(sign)) return sign;
  const withoutAccent = sign.normalize("NFD").replace(/\p{M}/gu, "");
  if (withoutAccent && [...withoutAccent].every(isKnown)) return withoutAccent;
  return /[\p{L}\p{N}]/u.test(sign) ? "?" : "";
}

/**
 * A name as jsPDF's own fonts can write it. Only one sign that they do not have, for example an
 * emoji, would make the whole name unreadable. So an emoji goes away and "č" becomes "c".
 */
export const toPdfText = (text: string): string =>
  [...text.normalize("NFC")].map(toKnown).join("").replace(/\s+/g, " ").trim();
